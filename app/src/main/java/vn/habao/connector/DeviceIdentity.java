package vn.habao.connector;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.jcraft.jsch.Identity;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.*;
import java.security.interfaces.RSAPublicKey;
import static java.nio.charset.StandardCharsets.US_ASCII;

/** JSch signs through AndroidKeyStore. Only the public half is exported for USB pairing. */
final class DeviceIdentity implements Identity {
    private static final String ALIAS = "connector-ssh-v1";
    private final PrivateKey key;
    private final byte[] blob;

    DeviceIdentity(Context context) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) {
            KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA", "AndroidKeyStore");
            gen.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setKeySize(3072)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                .build());
            gen.generateKeyPair();
        }
        key = (PrivateKey) ks.getKey(ALIAS, null);
        RSAPublicKey pub = (RSAPublicKey) ks.getCertificate(ALIAS).getPublicKey();
        blob = pack("ssh-rsa".getBytes(US_ASCII), pub.getPublicExponent().toByteArray(),
                    pub.getModulus().toByteArray());
        File dir = context.getExternalFilesDir(null);
        if (dir != null) {
            try (FileOutputStream out = new FileOutputStream(new File(dir, "connector.pub"))) {
                out.write(("ssh-rsa " + Base64.encodeToString(blob, Base64.NO_WRAP)).getBytes(US_ASCII));
            }
        }
    }

    private static byte[] pack(byte[]... parts) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(bytes);
        for (byte[] part : parts) {
            out.writeInt(part.length);
            out.write(part);
        }
        return bytes.toByteArray();
    }

    public byte[] getSignature(byte[] data, String algorithm) {
        try {
            if (!"rsa-sha2-256".equals(algorithm) && !"rsa-sha2-512".equals(algorithm)) return null;
            Signature signer = Signature.getInstance(algorithm.endsWith("512") ? "SHA512withRSA" : "SHA256withRSA");
            signer.initSign(key);
            signer.update(data);
            return pack(algorithm.getBytes(US_ASCII), signer.sign());
        } catch (GeneralSecurityException | IOException ex) { return null; }
    }

    public byte[] getSignature(byte[] data) { return getSignature(data, "rsa-sha2-256"); }
    public boolean setPassphrase(byte[] pass) { return true; }
    public byte[] getPublicKeyBlob() { return blob.clone(); }
    public String getName() { return ALIAS; }
    public String getAlgName() { return "ssh-rsa"; }
    public boolean isEncrypted() { return false; }
    public void clear() {}
}
