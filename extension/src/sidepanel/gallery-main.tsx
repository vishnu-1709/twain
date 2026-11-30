import { render } from 'preact';
import '@fontsource/geist/latin-400.css';
import '@fontsource/geist/latin-500.css';
import '@fontsource/geist/latin-600.css';
import '@fontsource/geist-mono/latin-400.css';
import '@fontsource/geist-mono/latin-500.css';
import '@fontsource/doto/latin-900.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';
import './styles/panel.css';
import { Gallery } from './components/Gallery';

const theme = new URLSearchParams(location.search).get('theme');
if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
render(<Gallery />, document.getElementById('app')!);
