import { render } from 'preact';
import './styles.css';
import { SheetApp } from './sheet/SheetApp';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('The page has no #app element');
}
render(<SheetApp />, root);
