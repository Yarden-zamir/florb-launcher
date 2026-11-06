import { render } from 'preact';
import './styles.css';
import { DrawerApp } from './drawer/DrawerApp';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('The page has no #app element');
}
render(<DrawerApp />, root);
