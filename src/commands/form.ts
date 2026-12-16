// Forms (solax docs/api.md "Forms"): an event's application form and standalone forms (surveys shared by link).
import type { Args, Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { bool, cursor, type Field, json, limit, op, readJson, s } from '../op.ts'

const eventArg = { name: 'id', describe: 'Event id' }
const formArg = { name: 'id', describe: 'Form id' }

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

// --fields: the whole list of questions as JSON (or @FILE). A bare string is a text question with that label:
// `["Name", {"label":"Size","field_type":"select","options":["S","M"],"required":true}]`. Keep a question (and
// its answers) by its `id`; one left out is deleted with every answer to it.
export function formFields(raw: string, flag: string): Record<string, unknown>[] {
  const value = readJson(raw, flag)
  if (!Array.isArray(value)) throw new UsageError(`--${flag} must be a JSON array of questions (the whole list).`)
  return value.map((item: unknown, i) => {
    const f = typeof item === 'string' ? { label: item } : item
    if (!isObject(f) || typeof f.label !== 'string' || f.label.trim() === '') throw new UsageError(`--${flag}: question ${i + 1} needs a non-empty "label".`)
    return f
  })
}

// One answer's value as the API stores it: text; a multi_select answer is its choices joined by `|`.
function answerValue(v: unknown, flag: string, field: string): string | null {
  if (v === null || typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v) && v.every((c) => typeof c === 'string' || typeof c === 'number')) {
    const choices = v.map(String)
    if (choices.some((c) => c.includes('|'))) throw new UsageError(`--${flag}: a choice of "${field}" contains "|".`)
    return choices.join('|')
  }
  throw new UsageError(`--${flag}: the answer to "${field}" must be text, a number, or a list of choices.`)
}

// --answers: JSON (or @FILE), either `{"FIELD_ID": "value", "FIELD_ID2": ["choice", "choice"]}` or the API's own
// `[{"field_id": "...", "value": "..."}]`. Lists become `a|b` (multi_select).
export function formAnswers(raw: string, flag: string): { field_id: string; value: string | null }[] {
  const value = readJson(raw, flag)
  if (Array.isArray(value)) {
    return value.map((a: unknown, i) => {
      if (!isObject(a) || typeof a.field_id !== 'string') throw new UsageError(`--${flag}: answer ${i + 1} needs a "field_id".`)
      return { field_id: a.field_id, value: answerValue(a.value ?? null, flag, a.field_id) }
    })
  }
  if (isObject(value)) return Object.entries(value).map(([field_id, v]) => ({ field_id, value: answerValue(v, flag, field_id) }))
  throw new UsageError(`--${flag} must be a JSON object {field_id: value} or an array [{field_id, value}].`)
}

export const answersField = (describe: string, extra: Partial<Field> = {}): Field =>
  json('answers', `${describe}: JSON {"FIELD_ID":"value"} (a list for several choices) or [{field_id, value}]`, { parse: formAnswers, ...extra })

const fieldsField = (required: boolean) =>
  json('fields', 'Questions, the whole list: JSON ["Label", {id?, label, field_type, required, for_admin, options}]', { parse: formFields, required })

const formAttrs = [
  s('title', 'Title'),
  s('description', 'Description'),
  s('submission_message', 'Shown after submitting'),
  bool('public_submissions', 'Anyone sees the responses (names only)'),
]

const submissions = (d: { data: unknown[]; next_cursor?: string | null }) =>
  autoTable(d.data, ['id', 'user', 'status', 'submitted_at'], 'No submissions.') + more(d)

type Form = { id: string; title: string }

// Event application forms
const eventFormGet = op({ group: 'event-form', name: 'get', describe: "An event's application form with its questions (None: no form).", method: 'get', path: '/api/v2/events/{id}/form', positionals: [eventArg] })

const eventFormSave = op({
  group: 'event-form',
  name: 'save',
  aliases: ['set'],
  describe: "Save an event's application form, created on the first save (operations level). --fields is the whole list.",
  method: 'put',
  path: '/api/v2/events/{id}/form',
  positionals: [eventArg],
  auth: true,
  body: [fieldsField(true), ...formAttrs],
  readable: (f: Form) => `Saved form ${f.id}.`,
  examples: [`sola event-form save EVENT --fields '["Name", {"label":"T-shirt","field_type":"select","options":["S","M","L"],"required":true}]'`],
})

const eventFormDetach = op({
  group: 'event-form',
  name: 'detach',
  aliases: ['delete'],
  describe: "Detach an event's form; the form and its answers stay (operations level).",
  method: 'delete',
  path: '/api/v2/events/{id}/form',
  positionals: [eventArg],
  auth: true,
  done: (a: Args) => `Detached the form of event ${a.positional.id}.`,
})

const eventFormSubmissions = op({ group: 'event-form', name: 'submissions', describe: "Every submission to an event's form, oldest first, with contact details (operations level).", method: 'get', path: '/api/v2/events/{id}/form/submissions', positionals: [eventArg], auth: true, readable: submissions })

const eventFormMine = op({ group: 'event-form', name: 'mine', describe: "Your submission to an event's form (None: not yet).", method: 'get', path: '/api/v2/events/{id}/form/submissions/mine', positionals: [eventArg], auth: true })

const eventFormAnswer = op({
  group: 'event-form',
  name: 'answer',
  describe: "Correct your answers to an event's form (replaces them) while the edit window is open.",
  method: 'patch',
  path: '/api/v2/events/{id}/form/submissions/mine',
  positionals: [eventArg],
  auth: true,
  body: [answersField('Answers', { required: true })],
  readable: (d: { id: string; status: string }) => `Updated submission ${d.id} (${d.status}).`,
})

const userArgs = [eventArg, { name: 'user_id', describe: "The applicant's user id" }]

const eventFormSubmission = op({ group: 'event-form', name: 'submission', describe: "One applicant's submission (the applicant or the operations level).", method: 'get', path: '/api/v2/events/{id}/form/submissions/{user_id}', positionals: userArgs, auth: true })

const eventFormFill = op({
  group: 'event-form',
  name: 'fill',
  describe: "Fill in the admin-only answers of an applicant's submission (operations level).",
  method: 'patch',
  path: '/api/v2/events/{id}/form/submissions/{user_id}',
  positionals: userArgs,
  auth: true,
  body: [answersField('Admin-only answers', { required: true })],
  readable: (d: { id: string }) => `Updated submission ${d.id}.`,
})

// Standalone forms
const formList = op({
  group: 'form',
  name: 'list',
  describe: 'Your forms: standalone ones and the forms of events you run, newest first.',
  method: 'get',
  path: '/api/v2/forms',
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'title', 'published', 'event_title', 'submission_count', 'created_at'], 'No forms.'),
})

const formCreate = op({
  group: 'form',
  name: 'create',
  describe: 'Create a standalone form (a draft unless --published true); share its id as the link.',
  method: 'post',
  path: '/api/v2/forms',
  auth: true,
  body: [...formAttrs, bool('published', 'Published (open for answers)'), fieldsField(false)],
  readable: (f: Form) => `Created form ${f.title} (${f.id}).`,
  examples: [`sola form create --title Survey --published true --fields '["Your name", {"label":"Topics","field_type":"multi_select","options":["AI","Web"]}]'`],
})

const formGet = op({ group: 'form', name: 'get', describe: 'A form and its questions (public when published).', method: 'get', path: '/api/v2/forms/{id}', positionals: [formArg] })

const formUpdate = op({
  group: 'form',
  name: 'update',
  describe: "Change a form (its author; an event's form: the event's operations level). --fields is the whole list.",
  method: 'patch',
  path: '/api/v2/forms/{id}',
  positionals: [formArg],
  auth: true,
  body: [...formAttrs, bool('published', 'Published (open for answers)'), fieldsField(false)],
  readable: (f: Form) => `Updated form ${f.id}.`,
})

const formDelete = op({ group: 'form', name: 'delete', describe: 'Delete a standalone form with every response (its author).', method: 'delete', path: '/api/v2/forms/{id}', positionals: [formArg], auth: true, done: (a: Args) => `Deleted form ${a.positional.id}.` })

const formSubmit = op({
  group: 'form',
  name: 'submit',
  describe: 'Answer a published standalone form; submitting again replaces your answers.',
  method: 'post',
  path: '/api/v2/forms/{id}/submissions',
  positionals: [formArg],
  auth: true,
  body: [answersField('Answers', { required: true })],
  readable: (d: { id: string; status: string }) => `Submitted ${d.id} (${d.status}).`,
  examples: [`sola form submit FORM --answers '{"FIELD1":"Ada","FIELD2":["AI","Web"]}'`],
})

const formMine = op({ group: 'form', name: 'mine', describe: 'Your submission to a form (None: not yet).', method: 'get', path: '/api/v2/forms/{id}/submissions/mine', positionals: [formArg], auth: true })

const formSubmissions = op({
  group: 'form',
  name: 'submissions',
  describe: "A page of a form's responses, newest first (managers; anyone, names only, with public submissions).",
  method: 'get',
  path: '/api/v2/forms/{id}/submissions',
  positionals: [formArg],
  query: [limit, cursor],
  readable: submissions,
})

const formExport = op({
  group: 'form',
  name: 'export',
  describe: 'Every response as CSV, printed as is (the form\'s managers).',
  method: 'get',
  path: '/api/v2/forms/{id}/submissions.csv',
  positionals: [formArg],
  auth: true,
  text: true,
  examples: ['sola form export FORM > responses.csv'],
})

const mySubmissions = op({
  group: 'me',
  name: 'form-submissions',
  describe: 'Forms you filled: your submissions, newest first, with each form.',
  method: 'get',
  path: '/api/v2/me/form-submissions',
  auth: true,
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'form', 'status', 'submitted_at'], 'No submissions.'),
})

export const eventFormCommands: Command<Context>[] = [eventFormGet, eventFormSave, eventFormDetach, eventFormSubmissions, eventFormMine, eventFormAnswer, eventFormSubmission, eventFormFill]
export const formCommands: Command<Context>[] = [formList, formCreate, formGet, formUpdate, formDelete, formSubmit, formMine, formSubmissions, formExport]
export const myFormCommands: Command<Context>[] = [mySubmissions]
