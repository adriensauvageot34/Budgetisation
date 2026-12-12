package fr.budgetisation.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.UUID;

/** Allows a camera app to write only the temporary photo named by the granted URI. */
public final class ReceiptPhotoProvider extends ContentProvider {
    static Uri newPhoto(android.content.Context context) throws IOException {
        File directory = new File(context.getCacheDir(), "receipt-camera");
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("Dossier du ticket indisponible.");
        long cutoff = System.currentTimeMillis() - 3_600_000;
        File[] old = directory.listFiles();
        if (old != null) for (File file : old) if (file.lastModified() < cutoff) file.delete();
        String name = UUID.randomUUID().toString() + ".jpg";
        if (!new File(directory, name).createNewFile()) throw new IOException("Fichier du ticket indisponible.");
        return Uri.parse("content://" + context.getPackageName() + ".receipt/" + name);
    }

    private File file(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (uri.getPathSegments().size() != 1 || name == null || !name.matches("[a-f0-9-]{36}\\.jpg"))
            throw new FileNotFoundException();
        return new File(new File(getContext().getCacheDir(), "receipt-camera"), name);
    }
    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "image/jpeg"; }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        try {
            File source = file(uri);
            String[] columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor cursor = new MatrixCursor(columns);
            Object[] row = new Object[columns.length];
            for (int i = 0; i < columns.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = source.getName();
                if (OpenableColumns.SIZE.equals(columns[i])) row[i] = source.length();
            }
            cursor.addRow(row);
            return cursor;
        } catch (FileNotFoundException invalid) { return null; }
    }
    @Override public int delete(Uri uri, String selection, String[] args) {
        try { return file(uri).delete() ? 1 : 0; } catch (FileNotFoundException invalid) { return 0; }
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
