// Thin better-sqlite3-compatible shim around a sql.js Database, so the
// shared schema/queries/logic run identically in the browser (standalone
// build) and on the Node server. Implements the subset the shared code
// uses: prepare().get/.all/.run, exec(), transaction(), pragma().

export function wrapSqlJsDb(sqlJsDb) {
  let txDepth = 0;

  function bindArgs(args) {
    if (args.length === 1 && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0])) {
      // Named parameters: better-sqlite3 uses @name/:name/$name in SQL and a
      // plain object; sql.js wants keys prefixed. Shared code uses positional
      // params only, but handle the object form defensively.
      const out = {};
      for (const [k, v] of Object.entries(args[0])) out[':' + k] = v;
      return out;
    }
    return args.map((v) => (v === undefined ? null : v));
  }

  function prepare(sql) {
    return {
      get(...args) {
        const stmt = sqlJsDb.prepare(sql);
        try {
          stmt.bind(bindArgs(args));
          if (!stmt.step()) return undefined;
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      all(...args) {
        const stmt = sqlJsDb.prepare(sql);
        const rows = [];
        try {
          stmt.bind(bindArgs(args));
          while (stmt.step()) rows.push(stmt.getAsObject());
          return rows;
        } finally {
          stmt.free();
        }
      },
      run(...args) {
        const stmt = sqlJsDb.prepare(sql);
        try {
          stmt.bind(bindArgs(args));
          stmt.step();
        } finally {
          stmt.free();
        }
        const changes = sqlJsDb.getRowsModified();
        let lastInsertRowid = 0;
        const idStmt = sqlJsDb.prepare('SELECT last_insert_rowid() AS id');
        try {
          if (idStmt.step()) lastInsertRowid = idStmt.getAsObject().id;
        } finally {
          idStmt.free();
        }
        return { changes, lastInsertRowid };
      },
    };
  }

  return {
    prepare,
    exec(sql) {
      sqlJsDb.exec(sql);
    },
    transaction(fn) {
      return (...args) => {
        if (txDepth > 0) return fn(...args); // nested: join the outer transaction
        sqlJsDb.exec('BEGIN');
        txDepth += 1;
        try {
          const result = fn(...args);
          sqlJsDb.exec('COMMIT');
          return result;
        } catch (err) {
          try { sqlJsDb.exec('ROLLBACK'); } catch { /* already rolled back */ }
          throw err;
        } finally {
          txDepth -= 1;
        }
      };
    },
    pragma(source, opts = {}) {
      const isAssignment = source.includes('=');
      if (isAssignment) {
        sqlJsDb.exec(`PRAGMA ${source}`);
        return undefined;
      }
      const res = sqlJsDb.exec(`PRAGMA ${source}`);
      if (!res.length || !res[0].values.length) return opts.simple ? undefined : [];
      if (opts.simple) return res[0].values[0][0];
      return res[0].values.map((row) => {
        const obj = {};
        res[0].columns.forEach((c, i) => { obj[c] = row[i]; });
        return obj;
      });
    },
    export() {
      return sqlJsDb.export();
    },
    close() {
      sqlJsDb.close();
    },
  };
}
