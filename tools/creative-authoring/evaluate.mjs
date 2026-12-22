import { connect } from "./discovery.mjs";
import { read, digest } from "./runtime.mjs";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";
const file = join(import.meta.dirname, "evaluation.json");
const { search, ledger, pin } = await connect(process.argv[2]);
const cases = read(file).map(([language, brief, target]) => {
  const options = search({ brief }).map((x) => x.id);
  return { language, target, options, hit: options.includes(target) };
});
console.log(
  JSON.stringify(
    {
      fixture: digest(file),
      ledger,
      pin: pin.commit,
      cases,
      summary: Object.fromEntries(
        ["th", "en"].map((lang) => {
          const rows = cases.filter((x) => x.language === lang);
          return [
            lang,
            {
              total: rows.length,
              top3: rows.filter((x) => x.hit).length,
              first: rows.filter((x) => x.options[0] === x.target).length,
            },
          ];
        }),
      ),
    },
    null,
    2,
  ),
);
