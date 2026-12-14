import {wordpressConnectorRelease} from '../data/wordpressConnectorRelease.js'

export default function WordPressConnectorDownload({release=wordpressConnectorRelease(import.meta.env)}) {
 return <section aria-label="Install WordPress connector" className="workspace-card space-y-3 p-3">
  <h3 className="font-semibold">1. Install the WordPress connector</h3>
  {release?<>
   <a className="workspace-button workspace-button-primary inline-flex max-w-full whitespace-normal" href={release.url} target="_blank" rel="noopener noreferrer">Download Anka WordPress Connector v{release.version} (.zip)</a>
   <ol className="list-decimal space-y-1 pl-5"><li>Download the ZIP and leave it zipped.</li><li>Sign in to your site's WordPress admin. Open Plugins → Add New Plugin → Upload Plugin.</li><li>Choose the ZIP, select Install Now, then Activate Plugin.</li><li>Return here, enter your site URL below and approve the connection in WordPress.</li></ol>
   <p>If a standalone Anka receiver is already active, ask your administrator to replace it with this combined connector.</p>
  </>:<p role="status">The connector download is not available for this Anka installation yet. Ask your Anka administrator to publish the connector package. If the approved connector is already installed on your site, you can continue below.</p>}
  <p>Installation does not publish or change your pages. Your WordPress site administrator approves the connection.</p>
 </section>
}
