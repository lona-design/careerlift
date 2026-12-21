"use client";

import Brand from "./brand";
import { useRef, useState } from "react";

const guides = {
  About: "CareerLift helps Indian fresh graduates describe their education, projects and skills in plain English. Every claim should come from your own experience.",
  Pricing: "CareerLift will offer three free requests per day, resetting at midnight Indian Standard Time. Failed responses won’t count.",
  FAQ: "Can I write a CV without work experience? Yes. Start with a college project, a volunteer role or a skill you’ve practised. Describe what you personally contributed.",
};

const examples = {
  CV: [
    "I helped with registrations for our college fest and kept track of 200 students in Excel.",
    "Tracked 200 student registrations in Excel for the college festival.",
  ],
  "Cover letter": [
    "I want this operations role because I liked organising registrations for our college fest.",
    "Managing registrations for our college festival sparked my interest in operations. I’d like to bring that same attention to detail to your team.",
  ],
};

export default function Home() {
  const [guide, setGuide] = useState<keyof typeof guides | null>(null);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const [sample, setSample] = useState<keyof typeof examples>("CV");

  return (
    <>
      <header>
        <Brand />
        <nav aria-label="Main">
          {(["About", "Pricing", "FAQ"] as const).map(item =>
            <button key={item} aria-expanded={guide === item}
              ref={guide === item ? guideTrigger : null}
              onClick={() => setGuide(guide === item ? null : item)}>
              {item}
            </button>
          )}
          <a href="/auth">Get started<span aria-hidden="true"> ↗</span></a>
        </nav>
      </header>
      <main>
        {guide && <aside>
          <strong>{guide}</strong>
          <p>{guides[guide]}</p>
          <button aria-label="Close guide" onClick={() => {
            guideTrigger.current?.focus();
            setGuide(null);
          }}>×</button>
        </aside>}
        <section className="hero">
          <small>For Indian fresh graduates</small>
          <h1>Start with <em>your story.</em></h1>
          <p>CareerLift is a CV and cover-letter coach that helps you turn college projects, skills and real experience into a clear first job application.</p>
        </section>
        <section className="example" aria-label="Sample edits">
          <div className="switch">
            <small>Sample edit</small>
            <div>
              {(["CV", "Cover letter"] as const).map(item =>
                <button key={item} aria-pressed={sample === item}
                  onClick={() => setSample(item)}>{item}</button>
              )}
            </div>
          </div>
          <div className="pages" aria-live="polite">
            {examples[sample].map((text, i) =>
              <article key={i}>
                <small>{i ? "After" : "Before"}</small>
                <p>{text}</p>
              </article>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
