import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Compass,
  LibraryBig,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ReadingWindow } from "./ReadingWindow";
import "./landing.css";

const readingPaths = [
  {
    category: "Urdu classics",
    title: "Raja Gidh",
    author: "Bano Qudsia",
    style: "olive",
    number: "01",
  },
  {
    category: "Stories that stay",
    title: "The Forty Rules of Love",
    author: "Elif Shafak",
    style: "clay",
    number: "02",
  },
  {
    category: "A fresh perspective",
    title: "Atomic Habits",
    author: "James Clear",
    style: "sand",
    number: "03",
  },
  {
    category: "A little adventure",
    title: "The Alchemist",
    author: "Paulo Coelho",
    style: "forest",
    number: "04",
  },
];

export function LandingPage() {
  return (
    <div className="landing-page">
      <section
        className="landing-hero section-width"
        aria-labelledby="landing-title"
      >
        <div className="landing-hero-copy">
          <p className="eyebrow">For the readers. For the seekers.</p>
          <h1 id="landing-title">
            A whole country
            <br />
            of books.
            <br />
            <em>One place to look.</em>
          </h1>
          <p className="landing-description">
            Your next story could be on any shelf. KitabKhoj brings the search
            across Pakistani bookstores together, so you can find where to buy
            it.
          </p>
          <div className="landing-actions">
            <Link className="button primary" to="/find">
              Find your next book <ArrowRight size={17} />
            </Link>
            <Link className="button" to="/multi-book">
              Find multiple books <ArrowRight size={17} />
            </Link>
            <Link className="text-link" to="/how-it-works">
              How it works <ArrowUpRight size={15} />
            </Link>
          </div>
          <div className="landing-reassurance">
            <span>
              <Check size={13} /> Free to search
            </span>
            <span>
              <Check size={13} /> No account needed
            </span>
            <span>
              <Check size={13} /> Buy directly from stores
            </span>
          </div>
        </div>
        <div className="landing-illustration">
          <span className="landing-window-label">
            THE KITABKHOJ READING ROOM
          </span>
          <ReadingWindow />
          <p>A little curiosity opens a thousand doors.</p>
        </div>
      </section>

      <section
        className="landing-shelves section-width"
        aria-label="Bookstore directory preview"
      >
        <p className="eyebrow">
          Independent shelves. Familiar names. More possibilities.
        </p>
        <div className="landing-store-names">
          <span>Book Corner</span>
          <i>✧</i>
          <span>Liberty Books</span>
          <i>✧</i>
          <span>Readings</span>
          <i>✧</i>
          <span>SuperBooks</span>
          <i>✧</i>
          <span>Books Turner</span>
        </div>
        <p>
          Sources in our directory. Live search coverage varies.{" "}
          <Link to="/bookstores">
            Explore the bookstores <ArrowUpRight size={13} />
          </Link>
        </p>
      </section>

      <section
        className="landing-purpose section-width"
        aria-labelledby="purpose-title"
      >
        <div className="landing-section-heading">
          <div>
            <p className="eyebrow">A better way to book-hunt</p>
            <h2 id="purpose-title">
              Keep the curiosity.
              <br />
              Lose the endless tabs.
            </h2>
          </div>
          <p>
            You know the book. Finding a copy shouldn’t mean starting the same
            search on every website. That’s where a little khoj comes in.
          </p>
        </div>
        <div className="landing-benefits">
          <article>
            <span className="landing-feature-icon">
              <LibraryBig size={25} strokeWidth={1.3} />
            </span>
            <span className="landing-chapter">I.</span>
            <h3>One search, many shelves</h3>
            <p>
              Look for a title, author or ISBN across selected bookstores, with
              matching listings in one place.
            </p>
          </article>
          <article>
            <span className="landing-feature-icon">
              <BookOpen size={25} strokeWidth={1.3} />
            </span>
            <span className="landing-chapter">II.</span>
            <h3>The details that matter</h3>
            <p>
              Compare the price, binding, language and stock information stores
              provide. See when a source couldn’t be checked.
            </p>
          </article>
          <article>
            <span className="landing-feature-icon">
              <Compass size={25} strokeWidth={1.3} />
            </span>
            <span className="landing-chapter">III.</span>
            <h3>A path to the original store</h3>
            <p>
              Follow a listing to its bookstore. Confirm the edition and final
              price, then buy directly from the people behind the shelf.
            </p>
          </article>
        </div>
      </section>

      <section
        className="landing-discover section-width"
        aria-labelledby="discover-title"
      >
        <div className="landing-section-heading">
          <div>
            <p className="eyebrow">Let curiosity choose the first page</p>
            <h2 id="discover-title">Where will your next read take you?</h2>
          </div>
          <Link className="text-link" to="/find">
            Make your own discovery <ArrowRight size={15} />
          </Link>
        </div>
        <div className="reading-paths">
          {readingPaths.map((path) => (
            <Link
              className={`reading-path path-${path.style}`}
              to={`/search?q=${encodeURIComponent(path.title)}`}
              key={path.title}
            >
              <div className="path-art" aria-hidden="true">
                <span className="path-spine" />
                <span className="path-number">{path.number}</span>
                <BookOpen size={30} strokeWidth={1} />
                <span className="path-art-title">{path.title}</span>
                <span className="path-flourish">✧</span>
              </div>
              <div className="path-copy">
                <p className="eyebrow">{path.category}</p>
                <h3>{path.title}</h3>
                <p>{path.author}</p>
                <span className="path-link">
                  Search this book <ArrowUpRight size={15} />
                </span>
              </div>
            </Link>
          ))}
        </div>
        <p className="landing-discover-note">
          A few starting points for your search. These are reading suggestions;
          stock and prices are checked when you search.
        </p>
      </section>

      <section className="landing-invitation section-width">
        <div className="invitation-ornament" aria-hidden="true">
          ✧
        </div>
        <p className="eyebrow">One search. More shelves.</p>
        <h2>
          Your next chapter starts
          <br />
          with a little <em>khoj.</em>
        </h2>
        <p>
          From the book everyone’s talking about to the one
          <br className="desktop-break" /> you’ve been meaning to read for
          years.
        </p>
        <Link className="button" to="/find">
          Step into the reading room <ArrowRight size={16} />
        </Link>
        <span className="invitation-urdu" lang="ur" dir="rtl">
          ہر کتاب کی تلاش
        </span>
      </section>
    </div>
  );
}
