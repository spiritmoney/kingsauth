// Loaded into every test file with `node --import` (see the "test" script).
//
// The Node test runner talks to each test file over the file's standard
// output: its own messages are binary frames, and anything else a test or the
// code under test prints (console.log, process.stdout.write) lands in the same
// stream between them. The runner finds frames by searching the stream for
// their two-byte header, so when a plain line arrives glued to a frame, or
// a chunk ends inside one, it can read garbage and fail the whole file with
// "Unable to deserialize cloned data due to invalid or unsupported version".
// It depends on how the operating system cuts the stream into chunks, so it
// shows up under load and passes when the file is run alone.
//
// Fix: in a test process, only the runner's own frames may use standard
// output. Everything else is written to standard error, which the runner
// reads separately and shows as it is. Nothing is hidden: the same lines
// still reach the log, and `kingsauth` itself is unchanged.
// See docs/release/flaky-tests.md.
if (process.env.NODE_TEST_CONTEXT) {
  const write = process.stdout.write.bind(process.stdout);
  const toStderr = process.stderr.write.bind(process.stderr);
  const isFrame = (chunk) => (typeof chunk !== "string" && chunk?.[0] === 0xff && chunk?.[1] === 0x0f);
  process.stdout.write = function (chunk, encoding, callback) {
    return isFrame(chunk) ? write(chunk, encoding, callback) : toStderr(chunk, encoding, callback);
  };
}
