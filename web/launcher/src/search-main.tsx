import { render } from 'preact';
import './styles.css';
import { SearchApp } from './SearchApp';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('The page has no #app element');
}
render(<SearchApp />, root);
