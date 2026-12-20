import ProtectedImage from './ProtectedImage.jsx'

export function AccountAvatar({ id, name = '', token, className = '' }) {
  return (
    <span className={'account-avatar ' + className} aria-hidden="true">
      {name.replace(/^@/, '').slice(0, 1).toUpperCase() || 'G'}
      {id && token && (
        <ProtectedImage key={id + token} path={'/api/people/' + id + '/photo'}
          token={token} alt="" className="account-avatar-image" optional />
      )}
    </span>
  )
}

export default function PostImage({ postId, token, author, video = false }) {
  return (
    <ProtectedImage
      path={'/api/posts/' + postId + (video ? '/video' : '/photo')}
      token={token}
      alt={(video ? 'Video' : 'Photo') + ' shared by ' + author}
      className="post-media"
      video={video}
    />
  )
}
