async function search(query) {
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'Bearer ' + process.env.TAVILY_API_KEY.trim(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query, search_depth: 'basic', max_results: 5, auto_parameters: false,
      include_answer: 'basic', include_raw_content: false,
    }),
  })
  if (!response.ok) throw Object.assign(new Error('Tavily search failed'), { upstreamStatus: response.status })
  const { answer, results } = await response.json()
  if (!Array.isArray(results)) throw new Error('Invalid Tavily search response')
  const sources = new Map()
  for (const result of results.slice(0, 5)) {
    let url
    try { url = new URL(result?.url) } catch { continue }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || sources.has(url.href)) continue
    if (typeof result.content !== 'string' || !result.content.trim()) continue
    const title = typeof result.title === 'string' ? result.title.trim().slice(0, 180) : ''
    sources.set(url.href, { url: url.href, title: title || url.hostname, excerpt: result.content.slice(0, 900) })
  }
  return { answer: typeof answer === 'string' ? answer.trim() : '', sources: [...sources.values()] }
}

function withSources(answer, sources) {
  if (sources.length) answer += '\n\nWeb sources'
  const citations = sources.map(({ url, title }) => {
    answer += '\n'
    const start = Array.from(answer).length
    answer += title
    return { url, title, start, end: Array.from(answer).length }
  })
  return { answer, citations }
}

module.exports = { search, withSources }
