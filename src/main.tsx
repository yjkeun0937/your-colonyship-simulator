import { render } from 'preact';
import { startLoop } from './app/store';
import { App } from './ui/App';
import './ui/style.css';

render(<App />, document.getElementById('app')!);
startLoop();
