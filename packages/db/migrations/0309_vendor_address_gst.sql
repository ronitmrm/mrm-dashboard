-- Vendors get their own address and GST number, like suppliers. Challans print both.
ALTER TABLE store.vendors
  ADD COLUMN address text,
  ADD COLUMN gst_number text;
