function createArtifactTracker({ db, emitEvent }) {
  function publish(artifact) {
    if (!artifact || typeof emitEvent !== 'function') return;
    emitEvent({
      notebookId: Number(artifact.notebookId) || null,
      scope: 'artifact',
      type: 'artifact.changed',
      stage: artifact.stage || '',
      artifactId: artifact.id || null,
      payload: {
        artifactType: artifact.type || '',
        status: artifact.status || '',
        confirmed: Boolean(artifact.confirmed),
        reviewFlags: artifact.reviewFlags || [],
        blockingIssues: artifact.blockingIssues || []
      }
    });
    if (artifact.confirmed) {
      emitEvent({
        notebookId: Number(artifact.notebookId) || null,
        scope: 'artifact',
        type: 'artifact.confirmed',
        stage: artifact.stage || '',
        artifactId: artifact.id || null,
        payload: {
          artifactType: artifact.type || '',
          status: artifact.status || ''
        }
      });
    }
  }

  async function create(notebookId, patch = {}, options = {}) {
    const artifact = await db.createArtifact({
      notebookId,
      ...patch
    }, options);
    publish(artifact);
    return artifact;
  }

  async function update(artifactId, patch = {}, options = {}) {
    const artifact = await db.updateArtifact(artifactId, patch, options);
    publish(artifact);
    return artifact;
  }

  return {
    create,
    update
  };
}

module.exports = {
  createArtifactTracker
};
