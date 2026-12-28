const { getZingo } = require("./getZingo");

async function executeZingoCliSync(command, params) {
  const zingo = getZingo(params);
  const status = await zingo.sync(command);

  if (zingo.syncState(status) === "stalled") {
    zingo.progressAt = Date.now(); // one restart per stall window
    zingo
      .syncRun()
      .catch((err) => console.error("Sync restart failed:", err.message));
  }

  return status;
}

module.exports = executeZingoCliSync;
