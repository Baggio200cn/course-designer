function createBackendEventBus({ db }) {
  async function emit(event = {}) {
    if (!db || typeof db.createBackendEvent !== 'function') return null;
    return await db.createBackendEvent(event);
  }

  async function list(filters = {}) {
    if (!db || typeof db.listBackendEvents !== 'function') return [];
    return await db.listBackendEvents(filters);
  }

  return {
    emit,
    list
  };
}

module.exports = {
  createBackendEventBus
};
