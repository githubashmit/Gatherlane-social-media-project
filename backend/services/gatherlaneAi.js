const { search, withSources } = require('./tavilySearch')
const aiError = (status, message) => Object.assign(new Error(message), { status })

function capabilities() {
  const available = Boolean(process.env.TAVILY_API_KEY?.trim())
  return { available, message: available ? '' : 'Add TAVILY_API_KEY to backend/.env and restart the backend.' }
}

function ensureAvailable() {
  const config = capabilities()
  if (!config.available) throw aiError(503, config.message)
}


const requests = new Map()

async function ask(userId, prompt, options) {
  ensureAvailable()
  const id = String(userId)
  const now = Date.now()
  for (const [key, entry] of requests) {
    if (!entry.active && entry.expiresAt <= now) requests.delete(key)
  }
  const entry = requests.get(id) ?? { count: 0, expiresAt: now + 3600000 }
  if (entry.active) throw aiError(409, 'An AI answer is already generating for your account.')
  if (requests.size >= 10000 && !requests.has(id) || entry.count >= 20) {
    throw aiError(429, 'AI request limit reached. Try again later.')
  }
  entry.count += 1
  entry.active = true
  requests.set(id, entry)
  try {
    return await searchAnswer(prompt, options)
  } finally {
    entry.active = false
  }
}

async function searchAnswer(prompt, { sharedText = '', group = false } = {}) {
  const query = [prompt, sharedText].filter(Boolean).join(' ').replace(/\s+/g, ' ')
  let result
  try {
    result = await search(Array.from(query).slice(0, 400).join(''))
  } catch (error) {
    if ([401, 403].includes(error.upstreamStatus)) {
      throw aiError(503, 'Tavily denied access. Check your API key in the Tavily dashboard.')
    }
    if ([429, 432, 433].includes(error.upstreamStatus)) {
      throw aiError(503, 'Tavily reached its request or credit limit. Check your Tavily dashboard.')
    }
    throw aiError(502, 'Tavily could not finish the search. Try again.')
  }
  const { answer, sources } = result
  const excerpts = sources.map(({ title, excerpt }) => title + '\n' + excerpt).join('\n\n')
  const text = answer || (excerpts ? 'Search excerpts\n\n' + excerpts : 'No results found. Try a more specific question.')
  if (group) {
    const links = sources.slice(0, 2).map(({ url }) => url).filter((url) => url.length <= 220)
    const body = Array.from(text).slice(0, 1300).join('')
    return { answer: [body, ...links].join('\n'), citations: [] }
  }
  return withSources(Array.from(text).slice(0, 10000).join(''), sources)
}

module.exports = { aiError, capabilities, ask }
