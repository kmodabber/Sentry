export { runPipeline, type PipelineOptions } from "./pipeline";
export { scoreResults, type ScoringConfig } from "./scorer";
export { STANDIN_CHECKS, standinRedFlags } from "./standins";
export {
  canonicalize,
  canonicalString,
  createSafeBrowsingCheck,
  expressions,
  type SafeBrowsingOptions,
} from "./checks/safebrowsing";
export {
  findRedFlags,
  redFlagsCheck,
  sumRedFlagPoints,
  type RedFlagHit,
  type RedFlagId,
} from "./checks/red-flags";
export {
  createLookalikeCheck,
  editDistance,
  findLookalike,
  SAFE_DOMAINS,
  type LookalikeMatch,
} from "./checks/lookalike";
export {
  createDisguisedCharactersCheck,
  findHomograph,
  type HomographMatch,
} from "./checks/disguised-characters";
export {
  createBrandMisuseCheck,
  findBrandMisuse,
  type BrandMisuseMatch,
} from "./checks/brand-misuse";
export { findKnownSite, knownSiteCheck, KNOWN_SITE_REASON } from "./checks/known-site";
export {
  createChecks,
  DEPLOYED_WORKER_URL,
  FEED_CHECK_IDS,
  type ChecksOptions,
} from "./checks/all";
export {
  buildOpenPhishIndex,
  createOpenPhishCheck,
  createOpenPhishFeed,
  hostIsOwnedByOnePublisher,
  memoryStore,
  OPENPHISH_HOST_REASON,
  OPENPHISH_REFRESH_MS,
  OPENPHISH_STORAGE_KEY,
  OPENPHISH_URL_REASON,
  type KeyValueStore,
  type OpenPhishFeed,
  type OpenPhishIndex,
  type OpenPhishMatch,
  type StoredOpenPhishList,
} from "./checks/openphish";
export { createWorkerClient, WorkerRequestError, type WorkerClient } from "./worker-client";
export { default as scoringConfig } from "./scoring.json";
