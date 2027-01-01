"""Local CPU worker. One line of JSON per request; never log speech or embeddings."""
import sys
import json
import base64
import io
import wave
from pathlib import Path
import numpy as np
import sherpa_onnx as so

root = Path(sys.argv[1])
rate = 16000
asr = None
extractor = None
vad = None
sys.stdout.reconfigure(encoding='utf-8')
sys.stdin.reconfigure(encoding='utf-8')


def segments(samples):
    global vad
    model = root / 'silero_vad.onnx'
    if not model.exists():
        return [samples]
    if vad is None:
        config = so.VadModelConfig()
        config.silero_vad.model = str(model)
        config.silero_vad.min_silence_duration = 0.48
        config.silero_vad.min_speech_duration = 0.14
        config.silero_vad.threshold = 0.42
        config.sample_rate = rate
        vad = so.VoiceActivityDetector(config, buffer_size_in_seconds=90)
    vad.reset()
    padded = np.pad(samples, (2048, 10240))
    for i in range(0, len(padded)-511, 512):
        vad.accept_waveform(padded[i:i+512])
    vad.flush()
    parts = []
    while not vad.empty():
        item = vad.front
        start = max(0, item.start - 2400)
        end = item.start + len(item.samples) + 1600
        parts.append(padded[start:end])
        vad.pop()
    return parts


def embedding(audio):
    global extractor
    if extractor is None:
        config = so.SpeakerEmbeddingExtractorConfig(model=str(root/'campplus.onnx'), num_threads=2)
        extractor = so.SpeakerEmbeddingExtractor(config)
    stream = extractor.create_stream()
    stream.accept_waveform(rate, audio)
    stream.input_finished()
    if not extractor.is_ready(stream):
        raise ValueError('short')
    vector = np.asarray(extractor.compute(stream), dtype=np.float32)
    norm = np.linalg.norm(vector)
    if not np.isfinite(norm) or norm == 0:
        raise ValueError('invalid')
    return (vector/norm).tolist()


def process(req):
    global asr
    if req['op'] == 'enroll':
        samples = np.frombuffer(base64.b64decode(req['pcm']), dtype='<i2').astype(np.float32)/32768
        if not 3*rate <= len(samples) <= 30*rate:
            return {'error':'请选择 3 至 30 秒的单人语音'}
        parts = segments(samples)
        if sum(map(len,parts)) < 2.5*rate:
            return {'error':'有效语音太短，请换一段清晰的单人录音'}
        return {'vector':embedding(np.concatenate(parts))}
    if asr is None and req.get('engine') == 'qwen3':
        q = root/'qwen3'
        asr = so.OfflineRecognizer.from_qwen3_asr(
            conv_frontend=str(q/'conv_frontend.onnx'), encoder=str(q/'encoder.int8.onnx'),
            decoder=str(q/'decoder.int8.onnx'), tokenizer=str(q/'tokenizer'),
            num_threads=4, max_new_tokens=384)
    if asr is None:
        asr = so.OfflineRecognizer.from_sense_voice(model=str(root/'model.int8.onnx'),
            tokens=str(root/'tokens.txt'), num_threads=2, use_itn=True, language='zh', debug=False)
    if req['op'] == 'warm':
        return {'ready':True}
    with wave.open(io.BytesIO(base64.b64decode(req['wav']))) as f:
        hz = f.getframerate()
        if hz not in (16000, 44100, 48000) or (f.getnchannels(),f.getsampwidth()) != (1,2):
            return {'error':'语音需为单声道 PCM16'}
        samples = np.frombuffer(f.readframes(hz*65),dtype='<i2').astype(np.float32)/32768
    if hz != rate and samples.size:
        # Anti-alias before decimation. The Agora browser normally sends 48 kHz mono.
        cutoff = 14400 / hz
        kernel = np.sinc(np.arange(-48,49)*cutoff)*np.hamming(97)
        filtered = np.convolve(samples,(kernel/kernel.sum()).astype(np.float32),mode='same')
        samples = filtered[::3].copy() if hz == 48000 else np.interp(
            np.arange(0,len(filtered),hz/rate),np.arange(len(filtered)),filtered).astype(np.float32)
    result = []
    # Boost quiet PCM conservatively. Keep digital silence and very faint noise unchanged.
    peak = np.max(np.abs(samples), initial=0)
    if 0.008 <= peak < 0.5:
        samples *= min(8, 0.5 / peak)
    parts = segments(samples)
    # Agora already delimits utterances per user. Preserve context across short pauses.
    if parts and not req.get('identify'):
        parts = [np.pad(samples, (1600, 1600))]
    for part in parts:
        stream = asr.create_stream()
        stream.accept_waveform(rate, part)
        asr.decode_stream(stream)
        text = stream.result.text.strip()
        if not any(c.isalnum() for c in text):
            continue
        item = {'text':text}
        if req.get('identify') and len(part) >= rate*1.5:
            try:
                item['vector'] = embedding(part)
            except Exception:
                item['unavailable'] = True
        result.append(item)
    return {'parts':result, 'vad':vad is not None}


for line in sys.stdin:
    try:
        answer = process(json.loads(line))
    except Exception as error:
        answer = {'error':'本地语音推理失败，请检查音频与模型文件 (' + type(error).__name__ + ')'}
    print(json.dumps(answer,allow_nan=False),flush=True)
