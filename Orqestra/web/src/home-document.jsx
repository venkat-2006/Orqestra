import Landing from './landing.jsx';
import { Footer, Header } from './public-chrome.jsx';

export default function HomeDocument() {
  return <>
    <a className="skip" href="#content">Skip to content</a>
    <Header />
    <main id="content"><Landing /></main>
    <Footer />
  </>;
}
