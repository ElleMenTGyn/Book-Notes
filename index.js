import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const db = new pg.Pool({
  host: process.env.PGHOST || "localhost",
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE || "booknotes",
  user: process.env.PGUSER || "postgres",
  password: process.env.PGPASSWORD || "",
});

db.query("select 1")
  .then(() => console.log("DB OK"))
  .catch(e  => console.error("DB ERROR:", e.message));

const app = express();
const port = process.env.PORT || 3000;

// __dirname em ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// view engine e middlewares
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// rotas mínimas
app.get("/", async (req, res) => {
  try {
    const { rows: books } = await db.query(`
      SELECT id, title, author, isbn10, isbn13, date_read, rating,
             LEFT(summary, 300) AS preview
      FROM public.books
      ORDER BY date_read DESC, id DESC
    `);

    res.render("pages/home", { books });
  } catch (err) {
    console.error("Erro ao carregar livros:", err);
    res.status(500).send("Erro ao carregar livros");
  }
});

app.get("/books/new", (req, res) => {
  // primeiro render: sem erros; book vazio
  res.render("pages/new", { errors: [], book: {} });
});

app.get("/books/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).send("ID inválido");
  }

  try {
    const { rows } = await db.query(
      `SELECT id, title, author, isbn10, isbn13, date_read, rating, summary
         FROM public.books
        WHERE id = $1`,
      [id]
    );

    if (rows.length === 0) {
      // nada encontrado para esse id
      return res.status(404).send("Livro não encontrado");
    }

    const book = rows[0];

    // ⚠️ Não acesse book.title aqui a não ser para log opcional:
    // console.log("Abrindo livro:", book.id, book.title);

    return res.render("pages/show", { book });
  } catch (err) {
    console.error("Erro ao carregar livro:", err);
    return res.status(500).send("Erro ao carregar livro");
  }
});

app.get("/books/:id/edit", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).send("ID inválido");

  try {
    const { rows } = await db.query(`
      SELECT id, title, author, isbn10, isbn13, date_read, rating, summary
      FROM public.books WHERE id = $1
    `, [id]);

    if (rows.length === 0) return res.status(404).send("Livro não encontrado");
    const book = rows[0];

    res.render("pages/edit", { errors: [], book });
  } catch (e) {
    console.error(e);
    res.status(500).send("Erro ao carregar livro");
  }
});

app.post("/books", async (req, res) => {
  // 1) coletar & normalizar
  const book = {
    title:   (req.body.title   || "").trim(),
    author:  (req.body.author  || "").trim(),
    isbn10:  (req.body.isbn10  || "").trim(),
    isbn13:  (req.body.isbn13  || "").trim(),
    date_read: (req.body.date_read || "").trim(),
    rating:  Number(req.body.rating),
    summary: (req.body.summary || "").trim(),
  };

  // transformar strings vazias em null (para colunas opcionais)
  const nullIfEmpty = (s) => (s && s.length ? s : null);
  book.isbn10 = nullIfEmpty(book.isbn10);
  book.isbn13 = nullIfEmpty(book.isbn13);

  // 2) validar (server-side)
  const errors = [];
  if (!book.title)   errors.push("Título é obrigatório.");
  if (!book.author)  errors.push("Autor é obrigatório.");
  if (!book.date_read) errors.push("Data lida é obrigatória.");
  if (!Number.isInteger(book.rating) || book.rating < 0 || book.rating > 10)
    errors.push("Nota deve ser um inteiro entre 0 e 10.");
  if (!book.summary) errors.push("Resumo é obrigatório.");
  // opcional: validar formato da data (YYYY-MM-DD)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(book.date_read))
    errors.push("Data inválida.");

  if (errors.length) {
    // re-renderiza o form com os erros e os valores digitados
    return res.status(400).render("pages/new", { errors, book });
  }

  // 3) gravar no Postgres
  try {
    const { rows } = await db.query(
      `INSERT INTO public.books
       (title, author, isbn10, isbn13, date_read, rating, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id`,
      [
        book.title, book.author, book.isbn10, book.isbn13,
        book.date_read, book.rating, book.summary,
      ]
    );

    const newId = rows[0].id;

    // 4) PRG: redirecionar (evita reenvio se der F5)
    // por enquanto manda para a home; quando criarmos /books/:id, redirecionamos pra lá.
    return res.redirect("/");
    // return res.redirect(`/books/${newId}`); // (quando existir a rota de detalhes)
  } catch (err) {
    console.error("Erro ao criar livro:", err);
    errors.push("Erro ao salvar no banco. Tente novamente.");
    return res.status(500).render("pages/new", { errors, book });
  }
});

app.post("/books/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).send("ID inválido");

  const book = {
    id,
    title:   (req.body.title   || "").trim(),
    author:  (req.body.author  || "").trim(),
    isbn10:  (req.body.isbn10  || "").trim() || null,
    isbn13:  (req.body.isbn13  || "").trim() || null,
    date_read: (req.body.date_read || "").trim(),
    rating:  Number(req.body.rating),
    summary: (req.body.summary || "").trim(),
  };

  const errors = [];
  if (!book.title) errors.push("Título é obrigatório.");
  if (!book.author) errors.push("Autor é obrigatório.");
  if (!book.date_read) errors.push("Data lida é obrigatória.");
  if (!Number.isInteger(book.rating) || book.rating < 0 || book.rating > 10)
    errors.push("Nota deve ser um inteiro entre 0 e 10.");
  if (!book.summary) errors.push("Resumo é obrigatório.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(book.date_read))
    errors.push("Data inválida.");

  if (errors.length) {
    return res.status(400).render("pages/edit", { errors, book });
  }

  try {
    const { rowCount } = await db.query(`
      UPDATE public.books
         SET title=$1, author=$2, isbn10=$3, isbn13=$4,
             date_read=$5, rating=$6, summary=$7, updated_at=now()
       WHERE id=$8
    `, [
      book.title, book.author, book.isbn10, book.isbn13,
      book.date_read, book.rating, book.summary, book.id
    ]);

    if (rowCount === 0) return res.status(404).send("Livro não encontrado");
    return res.redirect(`/books/${book.id}`);
  } catch (e) {
    console.error("Erro ao atualizar:", e);
    errors.push("Erro ao salvar no banco. Tente novamente.");
    return res.status(500).render("pages/edit", { errors, book });
  }
});

app.post("/books/:id/delete", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).send("ID inválido");

  try {
    await db.query("DELETE FROM public.books WHERE id = $1", [id]);
    return res.redirect("/");
  } catch (e) {
    console.error("Erro ao excluir:", e);
    return res.status(500).send("Erro ao excluir livro");
  }
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});