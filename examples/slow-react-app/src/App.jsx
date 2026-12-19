import Hero from './components/Hero.jsx';
import PromoBanner from './components/PromoBanner.jsx';
import ProductList from './components/ProductList.jsx';
import SalesChart from './components/SalesChart.jsx';

export default function App() {
  return (
    <>
      <header className="nav">Trailhead Outfitters</header>
      <PromoBanner />
      <Hero />
      <ProductList />
      <SalesChart />
    </>
  );
}
