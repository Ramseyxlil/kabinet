// Entry point of the Function App in the local dev stack. Installs the local fakes first, then loads
// the normal functions, then routes push and SMS to the log again (index.ts sets real senders).
import { installLocalFakes, installLocalSenders } from "../../api/src/dev/local.js";

installLocalFakes();
await import("./index.js");
installLocalSenders();
