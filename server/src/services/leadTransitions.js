// The lead status table (PRD 9.4), in a module of its own so the services that SHOW what a role may
// do (list, detail) and the engine that ENFORCES it read the very same table.
const ALL = ['business_staff', 'business_owner', 'agency_admin'];
const OWNER_ADMIN = ['business_owner', 'agency_admin'];

// PRD 9.4. TABLE[from][to] = roles that may make the move. Won is terminal; a lost lead can only
// be reopened (to contacted) by an owner or admin.
export const LEAD_TRANSITIONS = {
  new: { contacted: ALL, lost: ALL },
  contacted: { qualified: ALL, lost: ALL },
  qualified: { visit: ALL, negotiation: ALL, lost: ALL },
  visit: { negotiation: ALL, won: ALL, lost: ALL },
  negotiation: { won: ALL, lost: ALL },
  lost: { contacted: OWNER_ADMIN },
  won: {},
};

/** Statuses `role` may move a lead from `status` to. The client renders exactly this list. */
export const allowedTransitions = (status, role) =>
  Object.entries(LEAD_TRANSITIONS[status] ?? {})
    .filter(([, roles]) => roles.includes(role))
    .map(([to]) => to);
