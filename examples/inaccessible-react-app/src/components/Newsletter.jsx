import { useId } from 'react';

export default function Newsletter() {
  const emailId = useId();

  return (
    <form id="newsletter" className="newsletter" onSubmit={(event) => event.preventDefault()}>
      <label htmlFor={emailId}>Email</label>
      <input id={emailId} type="email" name="email" />
      <button type="submit">Sign up</button>
      <small className="muted">One email a month. No spam.</small>
    </form>
  );
}
