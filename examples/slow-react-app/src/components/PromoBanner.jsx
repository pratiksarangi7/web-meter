import { useEffect, useState } from 'react';

export default function PromoBanner() {
  const [promo, setPromo] = useState(null);

  useEffect(() => {
    const id = setTimeout(() => setPromo('Free shipping on orders over $50, this week only'), 600);
    return () => clearTimeout(id);
  }, []);

  if (!promo) return null;
  return <div className="promo">{promo}</div>;
}
