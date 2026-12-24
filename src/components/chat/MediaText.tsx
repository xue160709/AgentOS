import { mediaParts } from '../../workspace-media'

export function MediaText({ text }: { text: string }) {
  return (
    <>
      {mediaParts(text).map((part, index) =>
        part.source ? (
          <a key={index} href="#" data-media={part.source} data-mm-label={part.text}>
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </>
  )
}
