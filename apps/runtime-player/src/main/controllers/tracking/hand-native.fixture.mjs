// No camera, UDP, or model access. Mimic the child process's independent pipes.
const [command, id, generation] = process.argv.slice(2);
const write = line => process.stdout.write(line + "\n");
if (command === "--list") {
  switch (process.env.HAND_LIST_TEST) {
    case "hang": setInterval(() => {}, 1000); break;
    case "large": write("a".repeat(1024 * 1024)); break;
    case "invalid": write('{"private":"not-for-diagnostics"'); break;
    case "duplicate": write('[{"id":"a","name":"A"},{"id":"a","name":"B"}]'); break;
    default: write('[{"id":"device#1","name":"カメラ"},{"id":"device#2","name":"カメラ"}]');
  }
} else if (command === "--camera") {
  const now = () => Number(process.hrtime.bigint() / 1000n);
  const side = { held: false, lastDetectedUs: null, arm: Array(3).fill(null), hand: Array(21).fill(null) };
  const frame = (seq, change = {}) => JSON.stringify({
    version: 1, generation: Number(generation), seq, captureUs: now() - 1000, ageUs: 200,
    width: 640, height: 480, left: side, right: side, ...change
  });
  const jpeg = seq => process.stderr.write(JSON.stringify({ preview: "/9j/2Q==", seq }) + "\n");
  if (id.startsWith("exit")) {
    process.stderr.write("not-for-diagnostics\n");
    process.exitCode = Number(id.slice(4));
  } else {
    if (id === "stuck") setInterval(() => {}, 1000);
    if (id === "ordered") {
      write("bad");
      write(" ".repeat(16385) + frame(10));
      write(frame(10, { generation: 1 }));
      write(frame(10, { captureUs: now() + 1e6 }));
      write(frame(10, { captureUs: now() - 200000 }));
      write(frame(10, { ageUs: 120001 }));
      const line = frame(2);
      process.stdout.write(line.slice(0, 42));
      write(line.slice(42));
      write(frame(2));
      write(frame(1));
      write(frame(3, { captureUs: now() - 60000 }));
      write(frame(4));
    }
    if (id === "one") write(frame(1));
    if (id === "late") {
      const line = frame(1);
      process.stdout.write(line.slice(0, 100));
      setTimeout(() => write(line.slice(100)), 150);
    }
    let seq = 0;
    process.stdin.on("data", chunk => {
      for (const key of chunk.toString()) {
        if (key === "P") {
          const next = ++seq;
          process.stderr.write("diagnostic\n");
          process.stderr.write(" ".repeat(128 * 1024 + 1) + "\n");
          process.stderr.write('{"preview":"YQ==","seq":1}' + "\n");
          if (next === 1) jpeg(next);
          setTimeout(() => {
            write(frame(next));
            if (next > 1) setTimeout(() => jpeg(next), 5);
          }, 10);
        } else if (key === "p") {
          write(frame(++seq));
          jpeg(seq);
        }
      }
    });
  }
}
