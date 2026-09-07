function summarizeError(error) {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  return String(error.message || error.stack || error);
}

function createTaskRuntime({ db, emitEvent }) {
  function publish(type, operation, payload = {}) {
    if (typeof emitEvent !== 'function') return;
    emitEvent({
      notebookId: Number(operation?.notebookId) || null,
      scope: 'operation',
      type,
      stage: operation?.stage || '',
      payload: {
        operationId: operation?.id || null,
        action: operation?.action || '',
        status: operation?.status || '',
        ...payload
      }
    });
  }

  async function listStageOperations(filters = {}) {
    return await db.listOperations(filters || {});
  }

  async function runStageAction(config = {}, action) {
    const operation = await db.createOperation({
      notebookId: Number(config.notebookId),
      stage: config.stage || 'framework',
      action: config.action || 'unknown',
      status: 'running',
      summary: config.summary || null,
      input: config.input ?? null,
      metadata: config.metadata || {},
      startedAt: new Date().toISOString()
    });
    publish('operation.started', operation, {
      summary: operation.summary || null
    });

    try {
      const value = await action(operation);
      const finalOperation = await db.updateOperation(operation.id, {
        status: 'completed',
        finishedAt: new Date().toISOString(),
        output: Object.prototype.hasOwnProperty.call(value || {}, 'output') ? value.output : null,
        warnings: Array.isArray(value?.warnings) ? value.warnings : [],
        outputArtifactIds: Array.isArray(value?.outputArtifactIds) ? value.outputArtifactIds : [],
        metadata: value?.metadata || {}
      });
      publish('operation.completed', finalOperation, {
        warnings: finalOperation.warnings || [],
        outputArtifactIds: finalOperation.outputArtifactIds || []
      });
      // Phase-6 M3.1：成功 operation 持久化时自动压缩详细字段（input/output/metadata/warnings）
      // 不影响本次 return 的 finalOperation（事件订阅者已收到原始数据）
      if (typeof db.compressOperationDetail === 'function') {
        try {
          await db.compressOperationDetail(operation.id, { level: 'auto' });
        } catch (err) {
          // 压缩失败不影响主业务
          console.warn('[task-runtime] 日志压缩失败（非致命）:', err.message);
        }
      }
      return { value, operation: finalOperation };
    } catch (error) {
      const failedOperation = await db.updateOperation(operation.id, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: summarizeError(error)
      });
      publish('operation.failed', failedOperation, {
        error: failedOperation.error || summarizeError(error)
      });
      throw error;
    }
  }

  return {
    listStageOperations,
    runStageAction
  };
}

module.exports = {
  createTaskRuntime
};
