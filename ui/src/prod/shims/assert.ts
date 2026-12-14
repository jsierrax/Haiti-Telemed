/*
  Node's `assert`, for the browser. @subsquid/scale-codec, which the SDK reaches through
  midnight-js-utils and wallet-sdk-address-format, imports it and calls `assert(condition,
  message)`. Vite would otherwise replace it with an empty module, so any such check would throw
  "assert is not a function" instead of checking.
*/
export default function assert(value: unknown, message?: string | Error): asserts value {
  if (value) return;
  if (message instanceof Error) throw message;
  throw new Error(message ?? "Assertion failed");
}
