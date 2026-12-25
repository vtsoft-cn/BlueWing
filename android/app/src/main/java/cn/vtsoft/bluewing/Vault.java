package cn.vtsoft.bluewing;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** One non-exportable key for this installation. The purpose binds each
 * envelope to its file type. Android generates a fresh IV for every write. */
final class Vault {
    private static final String ALIAS = "cn.vtsoft.bluewing.local.v1";
    private static SecretKey cached;
    private static synchronized SecretKey key() throws Exception {
        if (cached != null) return cached;
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            cached = (SecretKey) ks.getKey(ALIAS, null);
        } else {
            KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            cached = gen.generateKey();
        }
        return cached;
    }

    static byte[] seal(String purpose, String clear) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        c.updateAAD(purpose.getBytes(StandardCharsets.UTF_8));
        byte[] bytes = clear.getBytes(StandardCharsets.UTF_8);
        try {
            byte[] encrypted = c.doFinal(bytes);
            return ByteBuffer.allocate(1+c.getIV().length+encrypted.length).put((byte)1).put(c.getIV()).put(encrypted).array();
        } finally { Arrays.fill(bytes, (byte)0); }
    }

    static String open(String purpose, byte[] bytes) throws Exception {
        if (bytes.length < 29 || bytes[0] != 1) throw new IllegalArgumentException("本机文件不完整");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128,bytes,1,12));
        c.updateAAD(purpose.getBytes(StandardCharsets.UTF_8));
        byte[] clear = c.doFinal(bytes,13,bytes.length-13);
        try { return new String(clear, StandardCharsets.UTF_8); }
        finally { Arrays.fill(clear,(byte)0); }
    }

    static String encode(String purpose,String text) throws Exception {
        return Base64.encodeToString(seal(purpose,text),Base64.NO_WRAP);
    }
    static String decode(String purpose,String text) throws Exception {
        return open(purpose,Base64.decode(text,Base64.DEFAULT));
    }
}
