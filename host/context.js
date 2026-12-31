'use strict'

function createHostContext(log, route) {
  const services = new Map()
  const cleanups = []
  const logger = {}
  for (const level of ['debug', 'info', 'warn', 'error', 'success']) {
    logger[level] = message => log('[' + level + '] ' + (message?.stack || String(message)))
  }
  return {
    logger,
    route,
    get(name) { return services.get(name) },
    provide(name, value) { services.set(name, value) },
    onDispose(fn) { cleanups.push(fn) },
    async dispose() {
      for (const cleanup of cleanups.splice(0).reverse()) {
        try { await cleanup() } catch (error) { logger.error(error) }
      }
      services.clear()
    },
  }
}

module.exports = { createHostContext }
