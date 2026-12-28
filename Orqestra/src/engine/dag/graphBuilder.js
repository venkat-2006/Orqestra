function buildGraph(workflowConfig) {

  const adjacencyList = Object.create(null);

  const inDegree = Object.create(null);

  const stepMap = Object.create(null);

  /*
    STEP 1:
    Create all nodes
  */

  for (const step of workflowConfig.steps) {

    adjacencyList[step.id] = [];

    inDegree[step.id] = 0;

    stepMap[step.id] = step;
  }

  /*
    STEP 2:
    Create edges
  */

  for (const step of workflowConfig.steps) {

    const dependencies =
      step.depends_on || [];

    for (const dependency of dependencies) {

      adjacencyList[dependency]
        .push(step.id);

      inDegree[step.id]++;
    }
  }

  return {
    adjacencyList,
    inDegree,
    stepMap
  };
}

module.exports = {
  buildGraph
};
