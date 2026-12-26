package com.lrj.trade.server.auditarchive;

import com.lrj.trade.core.TradeException;
import java.io.IOException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.sync.RequestBody;
import java.net.URI;
import java.time.Duration;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.BucketVersioningStatus;
import software.amazon.awssdk.services.s3.model.S3Exception;

/** 交易档案的条件写入与精确回读只使用当前来源的独立身份。 */
final class S3ArchiveObjects implements ArchiveObjects, AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(S3ArchiveObjects.class);
    private final S3Client writer;
    private final S3Client reader;
    private final String bucket;

    static S3ArchiveObjects open(URI endpoint, String bucket, String region, String writeKey, String writeSecret,
            String restoreKey, String restoreSecret) {
        if (!("http".equals(endpoint.getScheme()) || "https".equals(endpoint.getScheme())) || endpoint.getHost() == null
                || endpoint.getUserInfo() != null || endpoint.getQuery() != null || endpoint.getFragment() != null
                || !bucket.matches("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]") || writeKey.isBlank() || restoreKey.isBlank()
                || writeSecret.isBlank() || restoreSecret.isBlank() || writeKey.equals(restoreKey) || writeSecret.equals(restoreSecret)) {
            throw new IllegalArgumentException("交易归档需要固定桶及分离的写入和恢复身份");
        }
        return new S3ArchiveObjects(client(endpoint, region, writeKey, writeSecret),
                client(endpoint, region, restoreKey, restoreSecret), bucket);
    }

    private static S3Client client(URI endpoint, String region, String key, String secret) {
        return S3Client.builder().endpointOverride(endpoint).region(Region.of(region)).forcePathStyle(true)
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(key, secret)))
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .overrideConfiguration(config -> config.apiCallTimeout(Duration.ofSeconds(12))
                        .apiCallAttemptTimeout(Duration.ofSeconds(5))).build();
    }

    S3ArchiveObjects(S3Client writer, S3Client reader, String bucket) {
        this.writer = writer;
        this.reader = reader;
        this.bucket = bucket;
    }

    /** 写入或复用固定档案版本，后续仍须完整回读。 */
    @Override
    public String putOnce(String key, byte[] bytes, String sha256) {
        try {
            if (writer.getBucketVersioning(request -> request.bucket(bucket)).status() != BucketVersioningStatus.ENABLED) {
                throw unavailable();
            }
            try {
                var result = writer.putObject(request -> request.bucket(bucket).key(key)
                        .ifNoneMatch("*").contentType("application/gzip").metadata(Map.of("sha256", sha256)),
                        RequestBody.fromBytes(bytes));
                return requireVersion(result.versionId());
            } catch (S3Exception failure) {
                if (failure.statusCode() != 412) throw failure;
                // 对象写入成功但响应可能丢失；仅复用相同摘要的已有版本，并由调用方再次核验。
                var existing = writer.headObject(request -> request.bucket(bucket).key(key));
                if (!sha256.equals(existing.metadata().get("sha256"))) throw unavailable();
                return requireVersion(existing.versionId());
            }
        } catch (SdkException failure) {
            storageFailure("put", failure);
            throw unavailable();
        }
    }

    /** 由写入身份回读已上传的准确版本。 */
    @Override
    public byte[] verify(String key, String version, int bytes) {
        return read(writer, key, version, bytes);
    }

    /** 恢复身份只读取工单允许的版本与长度。 */
    @Override
    public byte[] recover(String key, String version, int bytes) {
        return read(reader, key, version, bytes);
    }

    private byte[] read(S3Client client, String key, String version, int bytes) {
        requireVersion(version);
        try (var input = client.getObject(request -> request.bucket(bucket).key(key).versionId(version))) {
            if (!version.equals(input.response().versionId()) || input.response().contentLength() != bytes) throw unavailable();
            return input.readNBytes(bytes + 1);
        } catch (SdkException | IOException failure) {
            storageFailure("read", failure);
            throw unavailable();
        }
    }

    private static void storageFailure(String operation, Exception failure) {
        Integer status = failure instanceof S3Exception response ? response.statusCode() : null;
        LOG.warn("交易归档存储请求未确认 operation={} status={} errorType={}",
                operation, status, failure.getClass().getSimpleName());
    }

    private static String requireVersion(String version) {
        if (version == null || version.isBlank() || "null".equals(version) || version.length() > 255) throw unavailable();
        return version;
    }

    private static TradeException unavailable() {
        return new TradeException("EVIDENCE_UNAVAILABLE", "交易档案暂不可用");
    }

    /** 关闭双身份客户端连接池，避免作业停止后占用连接。 */
    @Override
    public void close() {
        writer.close();
        reader.close();
    }
}
