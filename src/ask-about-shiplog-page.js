// Keep the follow-up route available independently of page data loading.
import { initAskAboutShiplog, initAskAboutShiplogActions } from "./ask-about-shiplog.js";
import { initFollowUpDisclosure } from "./follow-up-disclosure.js";

// First, so the folded form (#3264) is open before an intent link focuses in it.
if (!initFollowUpDisclosure()) {
  initAskAboutShiplog();
  initAskAboutShiplogActions();
}
