import { Fragment } from 'react'

export default function MentionText({ text, references }) {
  const matches = Array.from(text.matchAll(/(?<![\w@.])@([a-z0-9_][a-z0-9_.]{2,29})(?![\w.])/gi))
  let offset = 0
  return <>{matches.map((match) => {
    const before = text.slice(offset, match.index)
    offset = match.index + match[0].length
    const name = match[1].toLowerCase()
    const id = references && Object.hasOwn(references, name) ? references[name] : ''
    return <Fragment key={match.index}>
      {before}<a className="text-blue-700 underline" href={id ? '#person/' + id : '#explore/user/' + name}>{match[0]}</a>
    </Fragment>
  })}{text.slice(offset)}</>
}
