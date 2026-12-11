// Follows, blocks, direct messages, reports, campaigns and their reviews —
// the social/moderation surface added to soon in 2026-11/12. Re-exported
// from api.js; the transport is shared.
import { request } from './api.js'

const enc = encodeURIComponent

// ── Follows (index public; the rest need auth) ──

// params: { direction: 'followers', target_id, target_type } — who follows a target;
// { user_id } — who that user follows; neither — your own follows (needs auth).
// include: 'profiles' embeds user/target cards. Paginated.
export const listFollows = (params) =>
  request('GET', '/follows', { params, auth: 'optional' })

// Recommendations and attendance roll-ups from people you follow.
export const followFeed = (params) =>
  request('GET', '/follows/feed', { params, auth: true })

export const follow = (targetType, targetId) =>
  request('POST', '/follows', { body: { target_type: targetType, target_id: targetId }, auth: true })

// id is the follow row's id (from listFollows), not the target's.
export const unfollow = (id) =>
  request('DELETE', `/follows/${enc(id)}`, { auth: true })

// ── Blocks (auth) ──

export const listBlocks = (params) =>
  request('GET', '/blocks', { params, auth: true })

export const block = (targetUserId) =>
  request('POST', '/blocks', { body: { target_user_id: targetUserId }, auth: true })

// id is the block row's id.
export const unblock = (id) =>
  request('DELETE', `/blocks/${enc(id)}`, { auth: true })

// ── Direct messages (auth; 404 unless MESSAGES_ENABLED) ──

// box: inbox | requests. 20 per page.
export const listConversations = ({ box, page } = {}) =>
  request('GET', '/conversations', { params: { box, page }, auth: true })

export const unreadMessageCount = () =>
  request('GET', '/conversations/unread_count', { auth: true })

// to: user id or username. Answers {conversation_id, message}.
export const startConversation = (to, body) =>
  request('POST', '/conversations', { body: { to, body }, auth: true })

export const getConversation = (id) =>
  request('GET', `/conversations/${enc(id)}`, { auth: true })

// 30 per page, oldest first; page with before/after (a message id). {data, has_more}.
export const conversationMessages = (id, { before, after } = {}) =>
  request('GET', `/conversations/${enc(id)}/messages`, { params: { before, after }, auth: true })

export const sendMessage = (id, body) =>
  request('POST', `/conversations/${enc(id)}/messages`, { body: { body }, auth: true })

// action: read | accept | mute | unmute.
export const conversationAction = (id, action) =>
  request('POST', `/conversations/${enc(id)}/${action}`, { auth: true })

// Clears the history for you only.
export const deleteConversation = (id) =>
  request('DELETE', `/conversations/${enc(id)}`, { auth: true })

// Can you message this user? {can_send, reason, conversation_id}.
export const dmPermission = (userId) =>
  request('GET', `/users/${enc(userId)}/dm_permission`, { auth: true })

export const reportMessage = (id, reason) =>
  request('POST', `/messages/${enc(id)}/report`, { body: { reason }, auth: true })

// Platform admin, reported messages only: the message, up to 20 earlier ones, and the users.
export const messageContext = (id) =>
  request('GET', `/messages/${enc(id)}/context`, { auth: true })

// ── Reports (create: any user; index/resolve: platform admin) ──

export const createReport = (fields) =>
  request('POST', '/reports', { body: { report: fields }, auth: true })

export const listReports = (params) =>
  request('GET', '/reports', { params, auth: true })

// status: resolved | dismissed.
export const resolveReport = (id, { status, note }) =>
  request('POST', `/reports/${enc(id)}/resolve`, { body: { status, note }, auth: true })

// ── Campaigns (index/show public, optional auth; writes: owner) ──

export const listCampaigns = (params) =>
  request('GET', '/campaigns', { params, auth: 'optional' })

export const getCampaign = (id) =>
  request('GET', `/campaigns/${enc(id)}`, { auth: 'optional' })

export const createCampaign = (fields) =>
  request('POST', '/campaigns', { body: { campaign: fields }, auth: true })

export const updateCampaign = (id, fields) =>
  request('PATCH', `/campaigns/${enc(id)}`, { body: { campaign: fields }, auth: true })

export const deleteCampaign = (id) =>
  request('DELETE', `/campaigns/${enc(id)}`, { auth: true })

// draft / changes_requested → in_review.
export const submitCampaign = (id) =>
  request('POST', `/campaigns/${enc(id)}/submit`, { auth: true })

// Reviews of campaigns you own.
export const listReviews = (params) =>
  request('GET', '/reviews', { params, auth: true })

// decision: approved | changes_requested (note required for the latter).
export const decideReview = (id, { decision, note }) =>
  request('POST', `/reviews/${enc(id)}/decide`, { body: { decision, note }, auth: true })
