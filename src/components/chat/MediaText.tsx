import { useI18n } from '../../i18n/i18n'
import { mediaParts } from '../../workspace-media'

export function MediaText({ text }: { text: string }) {
  const { t } = useI18n()
  return (
    <>
      {mediaParts(text).map((part, index) =>
        part.source ? (
          <a
            key={index}
            href="#"
            data-media={part.source}
            data-mm-label={/[\\/?#]/.test(part.text) ? t('filePanel.previewTitle') : part.text}
            data-mm-sensitive="true"
          >
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </>
  )
}
