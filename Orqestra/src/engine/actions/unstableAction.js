// let counter = 0;

// async function unstableAction() {

//   counter++;

//   console.log(
//     'Attempt:',
//     counter
//   );

//   if (counter < 3) {

//     throw new Error(
//       'Temporary failure'
//     );

//   }

//   return {
//     success: true
//   };
// }

// module.exports = unstableAction;

async function unstableAction() {

  throw new Error(
    'Always fails'
  );

}

module.exports = unstableAction;