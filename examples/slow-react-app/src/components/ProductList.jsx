import _ from 'lodash';
import moment from 'moment';
import { products } from '../lib/products.js';
import { scoreProduct } from '../lib/score.js';

export default function ProductList() {
  const ranked = _.orderBy(products, (p) => scoreProduct(p), 'desc');

  return (
    <section className="products">
      {ranked.slice(0, 12).map((p) => (
        <article key={p.id} className="card">
          <h3>{p.name}</h3>
          <p>${p.price}</p>
          <small>Added {moment(p.addedAt).format('MMM D, YYYY')}</small>
        </article>
      ))}
    </section>
  );
}
