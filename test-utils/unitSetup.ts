/**
 * Jest `setupFilesAfterEnv` for the unit specs. State that a shared double keeps
 * in memory is emptied here, so no test inherits the last one's.
 */
import { fakeCast } from "@/test-utils/googleCastModule";

beforeEach(() => {
  fakeCast.reset();
});
