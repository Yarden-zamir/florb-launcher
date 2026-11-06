import { render } from 'preact';
import './styles.css';
import { GridApp } from './grid/GridApp';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('The page has no #app element');
}
render(<GridApp />, root);
