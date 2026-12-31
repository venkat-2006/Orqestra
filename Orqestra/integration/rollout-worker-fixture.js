const { existsSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const actions = require('../src/engine/actionRegistry');

const gates = new Map([
  ['left', process.env.ROLL_OUT_PARALLEL_GATE],
  ['right', process.env.ROLL_OUT_PARALLEL_GATE],
  ['interrupted', process.env.ROLL_OUT_CRASH_GATE]
]);
const executeLog = actions.log;
actions.log = async (step, context) => {
  const gate = gates.get(step.id);
  if (gate) {
    while (!existsSync(gate)) await delay(25);
  }
  return executeLog(step, context);
};
