// Community profiles ("社区名片") — soon design/SOCIAL_PROFILE.md.
// Re-exported from api.js so integrations (Sola Agent) can import them.
import { request } from './api.js'

const collection = (group) => `/groups/${encodeURIComponent(group)}/social_profiles`

export const listSocialProfiles = (group, { roleTag, fieldTag, q, page, limit } = {}) =>
  request('GET', collection(group), {
    params: { role_tag: roleTag, field_tag: fieldTag, q, page, limit },
    auth: 'optional',
  })

export const getSocialProfile = (id) =>
  request('GET', `/social_profiles/${encodeURIComponent(id)}`, { auth: 'optional' })

// null when you have no card in this group yet.
export const getMySocialProfile = (group) =>
  request('GET', `${collection(group)}/mine`, { auth: true })

// Creates or updates your card. `publish`: true / false / undefined (unchanged).
export const saveMySocialProfile = (group, fields, publish) =>
  request('PUT', `${collection(group)}/mine`, {
    body: { social_profile: fields, ...(publish === undefined ? {} : { publish }) },
    auth: true,
  })

export const deleteMySocialProfile = (group) =>
  request('DELETE', `${collection(group)}/mine`, { auth: true })

// Any profile by id: its author or a group manager.
export const removeSocialProfile = (id) =>
  request('DELETE', `/social_profiles/${encodeURIComponent(id)}`, { auth: true })

export const hideSocialProfile = (id) =>
  request('POST', `/social_profiles/${encodeURIComponent(id)}/hide`, { auth: true })

export const unhideSocialProfile = (id) =>
  request('POST', `/social_profiles/${encodeURIComponent(id)}/unhide`, { auth: true })
