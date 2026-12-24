// Versions of the public policies and in-app notices. Bump a version when the text changes in a way people must see again:
// the app then asks each person to acknowledge the new notice, and new sign-ups record the version they accepted.
export const LEGAL_VERSIONS = {
  terms: '2026-12-24',
  privacy: '2026-12-24',
  dpa: '2026-12-24',
};

// In-app notices a person acknowledges. 'location' is shown before GPS attendance and geofenced calls are used.
export const NOTICES = {
  location: '2026-12-10.2', // .2: tracking is part of employment with notice; people acknowledge, they do not consent
};

// Shown to the company admin before the AI assistant can be turned on; the accepted version goes in the audit log.
export const AI_DISCLOSURE = {
  version: '2026-12-24',
  text: 'When someone asks the assistant a question, DOSE sends the question as typed, recent messages in that chat, your company name, their name, and activity totals for the people they may already see (names, designations, calls, attendance days, RCPA counts and average market share, targets and pending expense counts) to Anthropic, an AI provider in the United States. DOSE does not add doctor names, bank details or locations, but anything a person types is sent. Tell your team before you turn this on.',
};
