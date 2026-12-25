import Header from './components/Header.jsx';
import Newsletter from './components/Newsletter.jsx';
import PlantList from './components/PlantList.jsx';

export default function App() {
  return (
    <>
      <Header />
      <main className="content">
        <section className="hero">
          <h1>Plants that forgive you</h1>
          <p>Hard to kill, easy to love.</p>
        </section>
        <PlantList />
        <Newsletter />
      </main>
    </>
  );
}
