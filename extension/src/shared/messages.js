/**
 * Message type constants shared between the popup, content script,
 * service worker, and (indirectly) the native helper.
 */

// popup <-> service worker
export const MSG = {
  // popup asks the worker for the candidate list of a tab
  GET_CANDIDATES: 'get-candidates',
  // worker -> popup: candidate list changed for the active tab
  CANDIDATES_UPDATED: 'candidates-updated',
  // popup asks the worker to start a download (enqueues a job)
  START_DOWNLOAD: 'start-download',
  // popup asks the worker to cancel a queued or running job
  CANCEL_DOWNLOAD: 'cancel-download',
  // popup asks the worker to re-run a failed / canceled job
  RETRY_JOB: 'retry-job',
  // popup asks the worker to drop one terminal job from the list
  CLEAR_JOB: 'clear-job',
  // popup asks the worker to drop all terminal jobs
  CLEAR_FINISHED: 'clear-finished',
  // popup asks the worker to reveal a finished file in the OS file manager
  REVEAL_FILE: 'reveal-file',
  // popup asks the worker for the full job list
  GET_JOBS: 'get-jobs',
  // worker -> popup: the job list changed (push)
  JOBS_UPDATED: 'jobs-updated',
  // worker -> popup: legacy single-job lifecycle (still used by chrome.downloads path)
  JOB_PROGRESS: 'job-progress',
  JOB_DONE: 'job-done',
  JOB_ERROR: 'job-error',
  // popup asks the worker whether the native helper is reachable
  GET_HELPER_STATUS: 'get-helper-status',
  // content script -> worker: <video> elements discovered in a frame
  DOM_VIDEOS: 'dom-videos',
};

// native messaging host name — must match installer/com.dloader.helper.json
export const NATIVE_HOST = 'com.dloader.helper';

// native helper protocol (see docs/PROTOCOL.md)
export const HELPER = {
  PING: 'ping',
  PONG: 'pong',
  START: 'start',
  CANCEL: 'cancel',
  REVEAL: 'reveal',
  REVEALED: 'revealed',
  PROGRESS: 'progress',
  DONE: 'done',
  ERROR: 'error',
};
