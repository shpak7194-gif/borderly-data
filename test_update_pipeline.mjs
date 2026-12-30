import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const sourceDir = process.cwd();
const temporaryDir = fs.mkdtempSync(path.join(os.tmpdir(), "borderly-update-test-"));

const sha256 = (filename) => createHash("sha256")
  .update(fs.readFileSync(filename))
  .digest("hex");

try {
  fs.cpSync(sourceDir, temporaryDir, {
    recursive: true,
    filter: (source) => !source.includes(`${path.sep}.git${path.sep}`),
  });

  const database = JSON.parse(
    fs.readFileSync(path.join(temporaryDir, "visa_requirements.json"), "utf8")
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(temporaryDir, "destinations.json"), "utf8")
  );
  const destinations = manifest.destinations;

  // Use the exact pinned Passport Index snapshot. Reconstructing the source
  // from the published matrix would accidentally copy official overrides back
  // into the general feed and would not test the real synchronization contract.
  const upstreamFile = path.join(temporaryDir, "passport_index_source.json");
  if (!fs.existsSync(upstreamFile)) {
    throw new Error("Pinned Passport Index snapshot is missing from the test copy");
  }

  const databaseFile = path.join(temporaryDir, "visa_requirements.json");
  const beforeHash = sha256(databaseFile);
  const result = spawnSync(process.execPath, ["update_visa_data.mjs"], {
    cwd: temporaryDir,
    env: {
      ...process.env,
      UPSTREAM_FILE: upstreamFile,
      OFFICIAL_CHECKS_OFFLINE: "1",
      BORDERLY_TODAY: database.updated,
    },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`Offline updater integration test failed with exit ${result.status}`);
  }
  const outcome = fs.readFileSync(path.join(temporaryDir, "update_result.txt"), "utf8").trim();
  if (outcome !== "no_changes") {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`Expected no_changes from deterministic update, got ${outcome}`);
  }
  if (sha256(databaseFile) !== beforeHash) {
    throw new Error("No-change updater test modified the published visa database");
  }
  if (!fs.existsSync(path.join(temporaryDir, "data_quality_review.json"))) {
    throw new Error("Updater did not produce a review report");
  }

  // The explicit pinned-source dispatch can publish official corrections without
  // accepting the live general feed. A pinned no-change run must remain atomic.
  const snapshot = database.sourceSnapshots["passport-index-data"];
  const pinnedPath = path.join(temporaryDir, snapshot.file);
  const immutableBytes = fs.readFileSync(pinnedPath);
  const versionFile = path.join(temporaryDir, "version.json");
  const baselineVersionHash = sha256(versionFile);
  const pinnedEnv = {
    ...process.env,
    OFFICIAL_CHECKS_OFFLINE: "1",
    BORDERLY_TODAY: database.updated,
  };
  delete pinnedEnv.UPSTREAM_FILE;
  const pinnedRun = () => spawnSync(process.execPath, ["update_visa_data.mjs", "--pinned-source"], {
    cwd: temporaryDir, env: pinnedEnv, encoding: "utf8",
  });
  const pinnedResult = pinnedRun();
  if (pinnedResult.status !== 0 ||
      fs.readFileSync(path.join(temporaryDir, "update_result.txt"), "utf8").trim() !== "no_changes" ||
      sha256(databaseFile) !== beforeHash) {
    throw new Error("Pinned-source update failed atomic no-change check: " + pinnedResult.stderr);
  }
  const tampered = JSON.parse(immutableBytes);
  tampered.AD.AU = { status: tampered.AD.AU.status === "e-visa" ? "visa required" : "e-visa" };
  fs.writeFileSync(pinnedPath, JSON.stringify(tampered));
  try {
    const rejected = pinnedRun();
    if (rejected.status === 0 || !rejected.stderr.includes("failed integrity validation") ||
        sha256(databaseFile) !== beforeHash || sha256(versionFile) !== baselineVersionHash) {
      throw new Error("Tampered immutable source was not rejected atomically.");
    }
  } finally {
    fs.writeFileSync(pinnedPath, immutableBytes);
  }

  // A large upstream change must still stop before release writes, with a
  // complete review artifact rather than just a count or a truncated sample.
  const bulk = JSON.parse(fs.readFileSync(upstreamFile, "utf8"));
  let edited = 0;
  outer: for (const row of Object.values(bulk)) {
    for (const [destination, rule] of Object.entries(row)) {
      row[destination] = { status: rule.status === "visa required" ? "e-visa" : "visa required" };
      if (++edited === 3500) break outer;
    }
  }
  const bulkFile = path.join(temporaryDir, "bulk-test-source.json");
  fs.writeFileSync(bulkFile, JSON.stringify(bulk));
  const bulkResult = spawnSync(process.execPath, ["update_visa_data.mjs"], {
    cwd: temporaryDir,
    env: { ...pinnedEnv, UPSTREAM_FILE: bulkFile },
    encoding: "utf8",
  });
  if (bulkResult.status === 0 || !bulkResult.stderr.includes("Safety stop:") ||
      sha256(databaseFile) !== beforeHash || sha256(versionFile) !== baselineVersionHash) {
    throw new Error("Bulk safety guard failed atomically: " + bulkResult.stderr);
  }
  const bulkReview = JSON.parse(fs.readFileSync(path.join(temporaryDir, "bulk_update_review.json"), "utf8"));
  if (bulkReview.published !== false || bulkReview.updaterLimit !== 2500 ||
      bulkReview.updaterChangedRules <= 2500 || bulkReview.changes.length < 2500 ||
      Object.values(bulkReview.counts).reduce((a,b) => a+b, 0) !== bulkReview.changes.length) {
    throw new Error("Bulk review is incomplete or safety guard changed.");
  }

  // A genuine category change in the pinned source must be published instead
  // of being silently quarantined. AD -> AU is an ordinary, unprotected pair;
  // its three certified external-territory mirrors must refresh in the same run.
  const changedUpstream = JSON.parse(fs.readFileSync(upstreamFile, "utf8"));
  const target = changedUpstream.AD.AU.status === "e-visa" ? "visa required" : "e-visa";
  changedUpstream.AD.AU = { status: target };
  fs.writeFileSync(path.join(temporaryDir,"small.json"), `${JSON.stringify(changedUpstream, null, 2)}\n`);
  const categoryResult = spawnSync(process.execPath, ["daily.mjs"], {
    cwd: temporaryDir,
    env: {
      ...process.env,
      UPSTREAM_FILE: path.join(temporaryDir,"small.json"),
      OFFICIAL_CHECKS_OFFLINE: "1",
      BORDERLY_TODAY: database.updated,
    },
    encoding: "utf8",
  });
  if (categoryResult.status !== 0) {
    process.stdout.write(categoryResult.stdout ?? "");
    process.stderr.write(categoryResult.stderr ?? "");
    throw new Error(
      `Offline category-refresh test failed with exit ${categoryResult.status}`
    );
  }
  const categoryOutcome = fs
    .readFileSync(path.join(temporaryDir, "update_result.txt"), "utf8")
    .trim();
  if (categoryOutcome !== "updated") {
    throw new Error(`Expected updated from category refresh, got ${categoryOutcome}`);
  }
  const changedDatabase = JSON.parse(fs.readFileSync(databaseFile, "utf8"));
  if (changedDatabase.passports?.["20"]?.["36"]?.status !== target) {
    throw new Error("Passport Index category change AD->AU was not published exactly");
  }
  for (const territoryId of ["162", "166", "574"]) {
    if (changedDatabase.passports?.["20"]?.[territoryId]?.status !== target) {
      throw new Error(`Certified Australia mirror ${territoryId} was not refreshed`);
    }
  }
  const exactness = spawnSync(
    process.execPath,
    ["validate_passport_index_exactness.mjs"],
    { cwd: temporaryDir, encoding: "utf8" }
  );
  if (exactness.status !== 0) {
    process.stdout.write(exactness.stdout ?? "");
    process.stderr.write(exactness.stderr ?? "");
    throw new Error("Published category refresh failed exactness validation");
  }

  console.log(
    "Offline update pipeline test passed: no-change run is atomic and " +
      "source category changes publish exactly."
  );
} finally {
  fs.rmSync(temporaryDir, { recursive: true, force: true });
}
