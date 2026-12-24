import { Helmet } from 'react-helmet-async';

const IMAGE = 'https://echolabsme.com/og-image-v2.png';

interface PageMetaProps {
  title: string;
  description: string;
  /** What a link's preview says, where it differs from the page's own title. */
  previewTitle?: string;
  previewDescription?: string;
}

/**
 * A public page's title and description, and what a link to it shows. A crawler
 * gets the prerendered page like anyone else, so these tags are the preview
 * (R856). `og:url` comes from `WebsiteLayout`, which knows the page's address
 * in each language.
 */
export function PageMeta({
  title,
  description,
  previewTitle = title,
  previewDescription = description,
}: PageMetaProps) {
  return (
    <Helmet>
      <title>{title}</title>
      <meta name="description" content={description} />
      <meta property="og:title" content={previewTitle} />
      <meta property="og:description" content={previewDescription} />
      <meta property="og:image" content={IMAGE} />
      <meta property="og:type" content="website" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:site" content="@EchoLabsME" />
      <meta name="twitter:title" content={previewTitle} />
      <meta name="twitter:description" content={previewDescription} />
      <meta name="twitter:image" content={IMAGE} />
    </Helmet>
  );
}
