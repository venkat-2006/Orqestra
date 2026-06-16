// // async function logAction(step) {
// //   console.log('[Orqestra LOG]', step.message);

// //   return {
// //     message: step.message
// //   };
// // }


// module.exports = logAction;
async function logAction(step) {

  console.log(
    `[START] ${step.id}`
  );

  await new Promise(
    resolve =>
      setTimeout(resolve, 3000)
  );

  console.log(
    `[END] ${step.id}`
  );

  return {
    message: step.message
  };
}

module.exports = logAction;