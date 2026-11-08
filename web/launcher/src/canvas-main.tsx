import { render } from 'preact';
import './styles.css';
import { startIconCheck } from './ui/iconCheck';
import { CanvasApp } from './canvas/CanvasApp';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('The page has no #app element');
}
render(<CanvasApp />, root);
startIconCheck();
