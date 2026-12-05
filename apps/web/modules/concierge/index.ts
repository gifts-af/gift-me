// Public API of the Gift Concierge product (T19, design §2.2). Code outside
// modules/concierge imports only from here. Server code only: this pulls in
// the server-only admin client, so never import it from a client component.
export { getConciergeSettings, saveConciergeSettings } from "./settings";
export type { ConciergeSettings, SaveResult } from "./settings";

export { notify, sendTestNotification } from "./notify/notify";
export type { NotifyDeps, NotifyInput, NotifyResult } from "./notify/notify";
export { createSupabaseNotifyStore } from "./notify/store";
export type { LinkRow, NewLink, NotifyStore } from "./notify/store";
export { defaultChannels, emailChannel } from "./notify/channels";
export type { Channel } from "./notify/channels";
export type { ActionName } from "./notify/actions";
// Templates and samples of each: for the phone-check scripts (email-samples.ts, email-html.ts).
export { SAMPLE_DATA, TEMPLATES } from "./notify/templates";
export { sampleEmails } from "./notify/samples";
export type { SampleEmail } from "./notify/samples";
export type { NotificationKind, RenderedEmail } from "./notify/templates";
// Chrome extension capture (ALL-22). SaveResult is aliased: settings exports one.
export { parseCaptureForm, saveCapture } from "./capture/capture";
export type { CaptureInput, SaveResult as CaptureSaveResult } from "./capture/capture";
export type { CaptureStore, NewCaptureRow } from "./capture/store";
export { confirmActionLink, readActionLink } from "./notify/links";
export type { ConfirmResult, LinkDeps, LinkView } from "./notify/links";
export { createCookieCaptureStore, createSupabaseCaptureStore } from "./capture/supabase-store";
// Reading captures into AI-suggested facts (ALL-25).
export { CaptureNotFound, processCapture } from "./capture/extract";
export type { Extraction, SavedFact } from "./capture/extract";
export { readUnreadCaptures } from "./capture/facts";
// The profile: what we know, guided questions, the readiness meter (ALL-26).
export {
  activeFacts,
  addFact,
  answerQuestions,
  confirmFact,
  deleteFact,
  getOpenQuestions,
  getProfile,
  setFactActive,
  skipQuestion,
  updateFact,
} from "./profile/profile";
export type { ActiveFact, Db, Profile, ProfileFact, Readiness } from "./profile/profile";
export { SENSITIVE_REFUSAL, isId, parseAnswers, parseFactEdit } from "./profile/rules";
export type { Answer } from "./profile/rules";

// People, occasions and budgets (ALL-21). Birthday and other occasion rules
// live in packages/core; parsing of the forms is in people/rules.ts.
export {
  addPerson,
  deletePerson,
  getPerson,
  importPeople,
  linkList,
  listImportedContactIds,
  listPeople,
  removeAddress,
  removeDatedOccasion,
  renamePerson,
  saveAddress,
  saveBudgets,
  setBirthYear,
  setDatedOccasion,
  setOccasionEnabled,
  setPhoto,
  setRelationship,
  unlinkList,
} from "./people/people";
export type { AddResult, DatedKind, ImportResult, PersonAddress, PersonCard, PersonDetail } from "./people/people";
export {
  parseAddressForm,
  parseBirthYear,
  MAX_BUDGET_CENTS,
  parseBudget,
  parseBudgetForm,
  parseImportRows,
  parseMonthDay,
  parsePersonForm,
  parseShareToken,
} from "./people/rules";
// Saved gifts for someone, private to the buyer (ALL-93).
export { countSavedGifts, listSavedGifts, removeSavedGift, saveGift, saveIdea, savedProductIds } from "./saved-gifts/saved-gifts";
export { parseSavedGiftForm } from "./saved-gifts/rules";
export type { SavedGift, SavedGiftInput } from "./saved-gifts/rules";
export type { AddressSaveResult, ImportAddress, ImportRow, PersonInput } from "./people/rules";

// The round engine (ALL-28): the daily tick and advancing one round. Ideas come from the
// idea engine below (ALL-27), bound in lib/wiring.ts.
export { advanceRound, runBuyerMessage, runRoundMessage, runTick } from "./rounds/engine";
export { dayOf } from "./rounds/steps";
export { addTickCounts, tickHeartbeat } from "./health/heartbeat";
export type { TickHeartbeat } from "./health/heartbeat";
export { runHealthCheck, sendCheckFailed } from "./health/run";
export type { HealthDeps, HealthResult } from "./health/run";
export { tellOrdered } from "./rounds/money-path";
export type { AdvanceResult, EngineDeps, EngineZinc, GenerateIdeas, JobResult, StepDeps, TickSummary } from "./rounds/engine";
export { planJobs } from "./rounds/fanout";
export type { JobMessage, QueuedJob, SendJobs } from "./rounds/fanout";
export { createSupabaseRoundStore } from "./rounds/store";
export type { Candidate, ClaimedRound, NewRoundRow, RoundContext, RoundFinish, RoundOrder, RoundStore } from "./rounds/store";
export { clearUnfiledNotes, pruneExpiredActionLinks, pruneLimitRows, pruneTrackingNumbers } from "./inbound/cleanup";
// The daily tracking news (ALL-33), run by the tick.
export { runTrackingNews } from "./tracking/news";
// The delivered email (ALL-33), told by the Zinc webhook and retried by the tick.
export { tellDelivered } from "./tracking/delivered";
export { markGiftArrived, type ArrivedDeps } from "./tracking/arrived";
export type { InboundCleanup } from "./inbound/cleanup";

// Paying for gifts from the user's own Zinc wallet (ALL-32): connect, phone, disconnect, Settings status.
export {
  cancelConnect,
  disconnect as disconnectZinc,
  fundingLookahead,
  getPaymentStatus,
  getPaymentSummary,
  getZincWallet,
  hasZincConnection,
  pollConnect,
  savePhone,
  startConnect,
} from "./zinc/connect";
export type { DisconnectDeps, PaymentResult, PaymentStatus, PaymentSummary } from "./zinc/connect";
export type { DbDeps, PlaceAddressHeld, PlaceHeld, ZincDeps } from "./zinc/types";
export { handleAppZincWebhook, handleZincWebhook } from "./zinc/events";
export { connectKey, type ConnectKey } from "./zinc/orders";
export { readCappedBody, readWebhookBody } from "./zinc/guard";
export { hasPaidFeatures } from "./paid-features";
// Who has been let into the concierge, by flag or card.
export {
  getAccessState,
  hasConciergeAccess,
} from "./access";
// Approving and buying from the user's own Zinc wallet (ALL-30, ALL-32 Task 6). The tick, the
// webhook route, Settings and the people actions bind these in lib/wiring.ts.
export { approveAndBuy } from "./purchase/approve";
export type { ApproveError, ApproveInput, ApproveResult, GiftOutcome } from "./purchase/approve";
export { capsFor } from "./purchase/approve";
export type { ShipTo } from "./purchase/approve";
export { quoteFailedOrder, replaceFailedOrder, replacementMaxCents } from "./purchase/replace";
export { fixHeldAddress, readAddressFix } from "./purchase/fix-address";
export type { AddressFix, FixAddressError, FixAddressResult } from "./purchase/fix-address";
export type { AddressSnapshot } from "./purchase/store";
export type { QuoteDeps, QuoteResult, ReplaceError, ReplaceInput, ReplaceResult } from "./purchase/replace";
// Buying a gift straight from someone's list (T104): Buy, Buy now and what each refusal says.
export { buyFromList, buyGift, checkGift, checkListGift, directBuyOpen, listBuyOpen, listBuyRefusalText, orderedListItems, quoteGift } from "./purchase/list-buy";
export type {
  BuyGiftInput,
  GiftSource,
  ListBuyDeps,
  ListBuyError,
  ListBuyInput,
  ListBuyOccasionView,
  ListBuyQuote,
  ListBuyQuoteInput,
  ListBuyRefusal,
  ListBuyView,
} from "./purchase/list-buy";
export { giftsOnOrder } from "./purchase/gifts-on-order";
export type { GiftOnPage } from "./purchase/gifts-on-order";
export { placeAddressHeld as placeAddressHeldFor, placeHeldForUser, placeRound, sweepStalePlacing } from "./purchase/place";
export type { PlaceOutcome } from "./purchase/place";
export type { PurchaseDeps } from "./purchase/store";
// Notes emailed to the notes address (ALL-31): the webhook route binds these.
export { handleInbound } from "./inbound/handle";
export type { InboundDeps, InboundOutcome } from "./inbound/handle";
export { createSupabaseInboundStore } from "./inbound/supabase-store";
export type { InboundStore } from "./inbound/store";
export { sendNotesTipOnce } from "./inbound/tip";
export { captureStoreFor } from "./capture/supabase-store";
// The gift idea engine (ALL-27): one run, its database glue, and what the Gift ideas screen reads.
export { runIdeas } from "./ideas/run";
export type { IdeaDeps, IdeaOutcome, IdeaRequest } from "./ideas/run";
export { createSupabaseIdeaStore } from "./ideas/store";
export { repriceIdeas } from "./ideas/reprice";
export type { AdminDb, IdeaInputs, IdeaRefusal, IdeaSettings, IdeaStore, SavedIdea } from "./ideas/store";
export { ideaRunOffer, onDemandIdeas, onDemandRun, type IdeaRunOffer, type OnDemandRun } from "./ideas/read";
export type { ShownIdea } from "./ideas/read";
// The person's linked list as the buyer sees it, for Buy on Gift ideas' list gifts.
export { personList } from "./rounds/approval";
// One Amazon product's name, price and photo from the app's Zinc key, for an Amazon link
// pasted on My list (ALL-141). Paid, so it takes the caller's daily allowance before calling
// Zinc; the raw Zinc call stays inside. The lists module's paste lookup is its only caller.
export { amazonPasteDetails } from "./zinc/products";
export type { AmazonPasteDetails, ZincProductDetails } from "./zinc/products";
export type { ZincHttp } from "./zinc/client";
// Paying by card: saving, reading and removing the buyer's card on Stripe's own page.
export {
  addCardState,
  cardBuyer,
  cardGoods,
  cardVisitAllowed,
  finishCardSession,
  removeCard,
  saveCardPhone,
  savedCard,
  startCardSession,
  waitingCardGifts,
} from "./stripe/card";
export type { CardBuyer, CardDeps, CardFrom, FeeSheet } from "./stripe/card";
// Settings > Paying for gifts > Payments: the buyer's card orders and their receipts.
export { cardPayment, cardPayments, type CardPayment } from "./stripe/payments";
export { capsForPayer, readPayer, type Payer } from "./purchase/payer";
// A card buyer's figures at a ship-to: the buy screen's quote.
export { quoteRound, type QuoteError, type RoundQuote } from "./purchase/quote";
export type { StripeHttp } from "./stripe/client";
// A wallet's balance at Zinc; the health check reads the app's own (T17).
export { getWallet } from "./zinc/account";
// The round screen (ALL-29): "None of these", a budget typed on an open round, and the page reads.
export type { DropBranch } from "./rounds/approval";
export { dropFailedOrder, rejectionOutlook, rejectRoundIdeas, roundAccess, roundView, setRoundBudget, skipRound } from "./rounds/approval";
export type { BuyYourself, DropResult, RejectInput, RejectionOutlook, RejectResult, SkipRoundResult, RoundPageIdea, RoundPageOrder, RoundPageView } from "./rounds/approval";
// Recording what costed calls cost.
export { costRecorder } from "./costs/record";
export type { Cost, CostKind, RecordCost } from "./costs/record";
// How a gift went over: saving an answer, the answer page, and a person's gift history.
export { runReactions } from "./reactions/ask";
export { giftHistory, hasPastGifts, reactionView, saveReaction } from "./reactions/reactions";
export type { PastGift, PastGiftOutcome, PastRound, ReactionRefusal, ReactionSaveResult, ReactionView } from "./reactions/reactions";
// Every gift round in progress, with its one status line, for Home and a person's page.
export { readHoldGate, type HoldGate } from "./rounds/hold-gate";
export { giftsInProgress, type GiftInProgress } from "./rounds/in-progress";
