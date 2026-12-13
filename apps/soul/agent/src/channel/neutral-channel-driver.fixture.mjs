// Control Channel integration fixture. The two production endpoints communicate via WS only.
import { createLazyChannel } from "./cockpit-channel.mjs";

const channel = createLazyChannel(process.argv[2]);
channel.onNeutralGesture((gesture) => process.send({ gesture }));
process.on("message", async (command) => {
  try {
    if (command === "connect") {
      await channel.connect();
      process.send({ connected: channel.connectionGeneration() });
    } else if (command === "close") {
      await channel.close();
      process.send({ closed: true });
    } else {
      process.send(await channel.sendNeutral(command));
    }
  } catch (error) {
    process.send({ failure: error.message });
  }
});
