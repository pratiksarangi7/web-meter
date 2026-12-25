import { useState } from 'react';
import IconButton from './IconButton.jsx';

const PLANTS = [
  { id: 'snake', name: 'Snake plant', note: 'Water monthly', emoji: '🪴' },
  { id: 'pothos', name: 'Golden pothos', note: 'Any light will do', emoji: '🌿' },
  { id: 'cactus', name: 'Bunny ear cactus', note: 'Forget it exists', emoji: '🌵' },
];

const picture = (emoji) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y="80" font-size="80">${emoji}</text></svg>`)}`;

export default function PlantList() {
  const [liked, setLiked] = useState([]);
  const [selected, setSelected] = useState(null);
  const selectedPlant = PLANTS.find((plant) => plant.id === selected);

  const toggleLike = (id) =>
    setLiked((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));

  return (
    <section id="plants" className="plants">
      {PLANTS.map((plant) => (
        <article key={plant.id} className="card">
          <img src={picture(plant.emoji)} alt="" width="100" height="100" />
          <h2 className="card-title">{plant.name}</h2>
          <p className="muted">{plant.note}</p>
          <IconButton
            icon="heart"
            label={`Like ${plant.name}`}
            aria-pressed={liked.includes(plant.id)}
            className={liked.includes(plant.id) ? 'liked' : ''}
            onClick={() => toggleLike(plant.id)}
          />
          <button type="button" className="details" onClick={() => setSelected(plant.id)}>
            {selected === plant.id ? 'In stock, ships tomorrow' : 'Check stock'}
            <span className="visually-hidden"> for {plant.name}</span>
          </button>
        </article>
      ))}
      <p role="status" className="visually-hidden">
        {selectedPlant && `${selectedPlant.name}: in stock, ships tomorrow`}
      </p>
    </section>
  );
}
