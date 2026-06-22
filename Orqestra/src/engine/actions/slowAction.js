async function slowAction() {

  console.log('[START]');

  await new Promise(resolve =>
    setTimeout(resolve, 30000)
  );

  console.log('[END]');

  return {
    success: true
  };
}

module.exports = slowAction;