import { EventEmitter } from "events";

export function register() {
  if (process.env.NODE_ENV !== "production") {
    EventEmitter.defaultMaxListeners = 0;
  }
}
