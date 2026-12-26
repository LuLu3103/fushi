-- 教材 PDF 参考 · 浏览器直连 Storage 签名链接
-- 静态站点没有服务端接口，改用已登录的浏览器 Supabase client 调 createSignedUrl。
-- createSignedUrl 需要当前角色对 storage.objects 有 SELECT 权限，因此仅放开
-- 私有 bucket `textbook-pdf` 中 ch-XX.pdf 的读取；bucket 仍为私有，不新增 public 访问，
-- 不修改其他 storage policy，也不插入或删除任何数据。
-- 在 Supabase SQL Editor 中整段执行；可安全重复执行。

drop policy if exists "textbook_pdf_read_authenticated" on storage.objects;

create policy "textbook_pdf_read_authenticated"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'textbook-pdf' and name ~ '^ch-[0-9]{2}\.pdf$');
