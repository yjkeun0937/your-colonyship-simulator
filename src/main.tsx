import { render } from 'preact';
import { startLoop } from './app/store';
import { App } from './ui/App';
import { startSounds } from './ui/sounds';
import './ui/style.css';

render(<App />, document.getElementById('app')!);
startLoop();
startSounds();
