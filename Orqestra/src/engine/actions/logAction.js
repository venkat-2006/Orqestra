async function logAction(step) {
  console.log('[Orqestra LOG]', step.message);

  return {
    message: step.message
  };
}

module.exports = logAction;